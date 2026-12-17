/**
 * Verification Suite for Chess.com Local Game Review Extension.
 * Tests anti-cheat gates, MAIN-world & DOM PGN extraction (with move-time stripping
 * and promotion figurine normalization), exact Chess.com board/piece theme extraction,
 * Stockfish 19 WASM UCI parsing, Expected Points / CAPS2 accuracy, and Coach commentary.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const {
  OFFSCREEN_IDLE_MS,
  validateReviewPayload,
  extractPgnResult,
  isBlockedSpectatorTabUrl,
  computeOrphanedGameStorageKeys,
  resolveOpenMode,
  shouldAutoOpenOnFinish,
  waitForOffscreenReady
} = require(path.join(ROOT, 'src/background/service-worker.js'));
const {
  decodeTCN,
  decodeTCNToSanMoves,
  parseThemeCssVariables,
  validateGameIsFinished,
  validateSpectatorEvalAllowed,
  cleanSanFromMoveNode,
  extractExactChessComTheme,
  ensureTerminalResultInPgn,
  formatTenthsToClkTag,
  buildPgnString,
  buildSpectatorArrowPath,
  buildSpectatorBestMoveOverlaySvgMarkup,
  getExactBoardGridRect,
  buildChessComNightModeCss,
  findNextGameIdInPresence,
  findLiveGameIdInGamelist
} = require(path.join(ROOT, 'src/content/content.js'));
const ChessCore = require(path.join(ROOT, 'src/review/js/chess.js'));
const ChessAssets = require(path.join(ROOT, 'src/review/js/pieces.js'));
const ChessSounds = require(path.join(ROOT, 'src/review/js/sounds.js'));
const TablebaseModule = require(path.join(ROOT, 'src/review/js/tablebase.js'));
const EnginePoolModule = require(path.join(ROOT, 'src/review/js/engine-pool.js'));
const AnalyzerModule = require(path.join(ROOT, 'src/review/js/analyzer.js'));
const CommentaryModule = require(path.join(ROOT, 'src/review/js/commentary.js'));
const PuzzlesModule = require(path.join(ROOT, 'src/puzzles/puzzles.js'));

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(err);
    failed++;
  }
}

async function runAll() {
  await test('Manifest V3, MAIN world bridge, icons, and Stockfish 19 Lite WASM files exist and are valid', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    assert.strictEqual(manifest.manifest_version, 3);
    assert.ok(manifest.permissions.includes('tabs') && manifest.permissions.includes('scripting'));
    assert.ok(manifest.content_security_policy.extension_pages.includes("'wasm-unsafe-eval'"));
    assert.ok(manifest.content_security_policy.extension_pages.includes('https://*.chesscomfiles.com'));
    assert.ok(fs.existsSync(path.join(ROOT, 'src/content/page-bridge.js')));
    assert.ok(fs.existsSync(path.join(ROOT, 'icons/icon16.png')));
    assert.ok(fs.existsSync(path.join(ROOT, 'icons/icon48.png')));
    assert.ok(fs.existsSync(path.join(ROOT, 'icons/icon128.png')));
    assert.ok(fs.existsSync(path.join(ROOT, 'src/review/lib/stockfish-19-lite-single.js')));
    assert.ok(fs.existsSync(path.join(ROOT, 'src/review/lib/stockfish-19-lite-single.wasm')));
  });

  await test('Anti-cheat gate blocks active/in-progress games in content script and service worker', () => {
    const live = validateGameIsFinished({
      hasLiveControls: true,
      hasGameOverModal: false,
      hasGameReviewCta: false,
      result: null
    });
    assert.strictEqual(live.allowed, false);

    const liveWithWeirdModal = validateGameIsFinished({
      hasLiveControls: true,
      hasGameOverModal: true,
      result: '1-0'
    });
    assert.strictEqual(liveWithWeirdModal.allowed, false);

    const inProgressStar = validateGameIsFinished({
      hasLiveControls: false,
      hasGameOverModal: false,
      result: '*'
    });
    assert.strictEqual(inProgressStar.allowed, false);

    const finishedMainWorld = validateGameIsFinished({
      hasLiveControls: false,
      hasGameOverModal: false,
      hasGameReviewCta: false,
      mainWorldGameOver: true,
      result: '0-1'
    });
    assert.strictEqual(finishedMainWorld.allowed, true);
    assert.strictEqual(finishedMainWorld.result, '0-1');

    assert.strictEqual(
      validateReviewPayload({ isFinished: false, pgn: '1. e4 e5 1-0', result: '1-0' }).ok,
      false
    );
    assert.strictEqual(
      validateReviewPayload({ isFinished: true, pgn: '[Result "*"]\n\n1. e4 e5 *', result: '*' }).ok,
      false
    );
    assert.strictEqual(
      validateReviewPayload({ isFinished: true, pgn: '[Result "½-½"]\n\n1. e4 e5 ½-½', result: '½-½' }).ok,
      true
    );
    assert.strictEqual(extractPgnResult('[Result "0-1"]\n\n1. e4 e5 0-1'), '0-1');
  });

  await test('DOM move cleaning strips Chess.com move-time tags and normalizes figurine promotions', () => {
    // Mock a Chess.com move node with [data-figurine="N"] and a .move-time child ("1.8s")
    const makeMockNode = (rawText) => ({
      querySelector: () => null,
      cloneNode: () => ({
        querySelectorAll: () => [],
        textContent: rawText
      })
    });

    assert.strictEqual(cleanSanFromMoveNode(makeMockNode('Nf3')), 'Nf3');
    assert.strictEqual(cleanSanFromMoveNode(makeMockNode('e8Q+')), 'e8=Q+');
    assert.strictEqual(cleanSanFromMoveNode(makeMockNode('exd8N')), 'exd8=N');
    assert.strictEqual(cleanSanFromMoveNode(makeMockNode('0-0-0')), 'O-O-O');

    // Verify ensureTerminalResultInPgn replaces lingering "*" when game finished by resignation/timeout
    const fixedPgn = ensureTerminalResultInPgn('[Event "Live Chess"]\n[Result "*"]\n\n1. e4 e5 *', '1-0');
    assert.ok(fixedPgn.includes('[Result "1-0"]'));
    assert.ok(fixedPgn.endsWith('1-0'));
    assert.strictEqual(validateReviewPayload({ isFinished: true, pgn: fixedPgn, result: '1-0' }).ok, true);
  });

  await test('Exact Chess.com theme extractor captures 2026 :root --theme-* (assets-themes.chess.com) and legacy CDN URLs', () => {
    const mockStyle = {
      textContent: `
        .board { background-image: url("https://images.chesscomfiles.com/chess-themes/boards/walnut/200.png"); }
        .piece.wp { background-image: url("https://images.chesscomfiles.com/chess-themes/pieces/icy_sea/150/wp.png"); }
      `
    };
    const mockDoc = {
      querySelectorAll: (sel) => (sel === 'style' ? [mockStyle] : []),
      querySelector: () => null,
      body: { className: '' }
    };
    const theme = extractExactChessComTheme(mockDoc, {});
    assert.strictEqual(theme.boardTheme, 'walnut');
    assert.strictEqual(
      theme.boardImageUrl,
      'https://images.chesscomfiles.com/chess-themes/boards/walnut/200.png'
    );
    assert.strictEqual(theme.pieceSet, 'icy_sea');
    assert.strictEqual(
      theme.pieceUrls.P,
      'https://images.chesscomfiles.com/chess-themes/pieces/icy_sea/150/wp.png'
    );
    assert.strictEqual(
      theme.pieceUrls.k,
      'https://images.chesscomfiles.com/chess-themes/pieces/icy_sea/150/bk.png'
    );

    // 2026 Chess.com :root --theme-* CSS variable extraction (assets-themes.chess.com)
    const rootCssText = `
      :root {
        --theme-board-style-image: url('https://assets-themes.chess.com/image/9rdwe/200.png');
        --theme-board-style-coordinate-color-light: #EBECD0;
        --theme-board-style-coordinate-color-dark: #739552;
        --theme-board-style-highlight-color: #ffff33;
        --theme-background-color: #302E2B;
        --theme-piece-set-wp: url('https://assets-themes.chess.com/image/ejgfv/150/wp.png');
        --theme-piece-set-bk: url('https://assets-themes.chess.com/image/ejgfv/150/bk.png');
      }
    `;
    const parsedVars = parseThemeCssVariables(rootCssText);
    assert.ok(parsedVars['--theme-board-style-image'].includes('assets-themes.chess.com/image/9rdwe/200.png'));

    const mock2026Doc = {
      documentElement: {},
      body: { className: '' },
      querySelectorAll: () => [],
      querySelector: () => null
    };
    const mock2026Win = {
      getComputedStyle: () => ({
        getPropertyValue: (name) => parsedVars[name] || ''
      })
    };
    const theme2026 = extractExactChessComTheme(mock2026Doc, mock2026Win);
    assert.strictEqual(theme2026.boardImageUrl, 'https://assets-themes.chess.com/image/9rdwe/200.png');
    assert.strictEqual(theme2026.coordLightColor, '#EBECD0');
    assert.strictEqual(theme2026.coordDarkColor, '#739552');
    assert.strictEqual(theme2026.pieceUrls.P, 'https://assets-themes.chess.com/image/ejgfv/150/wp.png');
    assert.strictEqual(theme2026.pieceUrls.k, 'https://assets-themes.chess.com/image/ejgfv/150/bk.png');
  });

  await test('Official Chess.com TCN decoder converts 2-char TCN move strings into canonical SAN moves', () => {
    // 1. e4 (e2->e4 = 'mC') e5 (e7->e5 = '0K') 2. Nf3 (g1->f3 = 'gv') Nc6 (b8->c6 = '5Q')
    const raw = decodeTCN('mC0Kgv5Q');
    assert.strictEqual(raw.length, 4);
    assert.deepStrictEqual(raw[0], { from: 'e2', to: 'e4' });
    assert.deepStrictEqual(raw[1], { from: 'e7', to: 'e5' });
    assert.deepStrictEqual(raw[2], { from: 'g1', to: 'f3' });
    assert.deepStrictEqual(raw[3], { from: 'b8', to: 'c6' });

    const sanMoves = decodeTCNToSanMoves('mC0Kgv5Q');
    assert.deepStrictEqual(sanMoves, ['e4', 'e5', 'Nf3', 'Nc6']);
  });

  await test('Chess rules engine parses Chess.com PGN with clocks and validates Morphy Opera Game checkmate', () => {
    const pgnWithClocks = `[Event "Live Chess"]
[White "Alice"]
[Black "Bob"]
[Result "1-0"]

1. e4 {[%clk 0:04:59.8]} e5 {[%clk 0:04:58.1]} 2. Qh5 {[%clk 0:04:55.0]} Nc6 {[%clk 0:04:52.0]} 3. Bc4 {[%clk 0:04:50.0]} Nf6 {[%clk 0:04:48.0]} 4. Qxf7# {[%clk 0:04:49.0]} 1-0`;

    const parsed = ChessCore.parsePgn(pgnWithClocks);
    assert.strictEqual(parsed.result, '1-0');
    assert.strictEqual(parsed.moves.length, 7);
    assert.strictEqual(parsed.moves[0].clock, '0:04:59.8');
    assert.strictEqual(parsed.moves[6].isCheckmate, true);

    const endGame = new ChessCore.ChessGame(parsed.finalFen);
    assert.strictEqual(endGame.isCheckmate(), true);
  });

  await test('Tactical detectors identify hanging pieces and knight forks', () => {
    const g = new ChessCore.ChessGame('r2qk2r/5N2/8/8/8/8/8/4K3 b kq - 0 1');
    const forks = g.getForkedTargets('f7', 'w');
    assert.ok(forks.length >= 2, 'Expected knight on f7 to fork >=2 targets');
    const targetTypes = forks.map((t) => t.type);
    assert.ok(targetTypes.includes('q') && targetTypes.includes('r'));

    const gRoyal = new ChessCore.ChessGame('2q1k3/8/3N4/8/8/8/8/4K3 b - - 0 1');
    const royalForks = gRoyal.getForkedTargets('d6', 'w');
    const royalTypes = royalForks.map((t) => t.type);
    assert.ok(royalTypes.includes('k') && royalTypes.includes('q'));

    const g2 = new ChessCore.ChessGame('4k3/8/8/3q4/8/1B6/8/4K3 w - - 0 1');
    const hanging = g2.getHangingPieces('b');
    assert.strictEqual(hanging.length, 1);
    assert.strictEqual(hanging[0].type, 'q');
    assert.strictEqual(hanging[0].sq, 'd5');
  });

  await test('UCI parser & score normalizer normalize Black-to-move scores and NNUE WDL to White perspective', () => {
    const info = EnginePoolModule.parseUciInfoLine(
      'info depth 16 seldepth 22 multipv 1 score cp 245 wdl 720 260 20 nodes 18000 pv e7e5 g1f3'
    );
    assert.strictEqual(info.depth, 16);
    assert.strictEqual(info.multipv, 1);
    assert.strictEqual(info.rawCp, 245);
    assert.deepStrictEqual(info.rawWdl, [720, 260, 20]);
    assert.deepStrictEqual(info.pvUci, ['e7e5', 'g1f3']);

    const normBlack = EnginePoolModule.normalizeScoreToWhite(info.rawCp, info.rawMate, 'b', info.rawWdl);
    assert.strictEqual(normBlack.cp, -245);
    assert.deepStrictEqual(normBlack.wdl, [20, 260, 720]);

    const normWhite = EnginePoolModule.normalizeScoreToWhite(info.rawCp, info.rawMate, 'w', info.rawWdl);
    assert.strictEqual(normWhite.cp, 245);
    assert.deepStrictEqual(normWhite.wdl, [720, 260, 20]);

    const normMateBlack = EnginePoolModule.normalizeScoreToWhite(null, 3, 'b', null);
    assert.strictEqual(normMateBlack.mate, -3);
    assert.deepStrictEqual(normMateBlack.wdl, [0, 0, 1000]);
  });

  await test('Real Stockfish 19 Lite WASM identifies itself, emits UCI_ShowWDL, and solves Scholar Mate locally', async () => {
    const sfFactory = require(path.join(ROOT, 'src/review/lib/stockfish-19-lite-single.js'));
    const sf = sfFactory();
    let idName = '';
    let seenWdl = null;
    const bestMove = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Stockfish timeout')), 8000);
      sf.listener = (line) => {
        if (line.startsWith('id name ')) {
          idName = line.slice(8).trim();
        } else if (line.startsWith('info ') && line.includes(' wdl ')) {
          const parsed = EnginePoolModule.parseUciInfoLine(line);
          if (parsed && parsed.rawWdl) seenWdl = parsed.rawWdl;
        } else if (line.startsWith('bestmove ')) {
          clearTimeout(timer);
          resolve(line.split(/\s+/)[1]);
        }
      };
      sf.processCommand('uci');
      sf.processCommand('setoption name UCI_ShowWDL value true');
      sf.processCommand('position fen r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4');
      sf.processCommand('go depth 8');
    });
    sf.terminate();
    assert.ok(idName.includes('Stockfish 19 Lite'), `Expected Stockfish 19 Lite, got: ${idName}`);
    assert.ok(Array.isArray(seenWdl) && seenWdl.length === 3, 'Expected UCI_ShowWDL output from Stockfish 19 Lite');
    assert.strictEqual(bestMove, 'h5f7');
  });

  await test('Exact Chess.com L-shaped Knight & unified straight SVG arrow paths are valid across all 8 Knight jumps', () => {
    const knightDeltas = [
      [2, 1], [2, -1], [-2, 1], [-2, -1],
      [1, 2], [1, -2], [-1, 2], [-1, -2]
    ];
    for (const [dc, dr] of knightDeltas) {
      const res = ChessAssets.buildChessComArrowPath(3, 3, 3 + dc, 3 + dr);
      assert.strictEqual(res.isKnight, true);
      assert.ok(res.d.startsWith('M ') && res.d.endsWith(' Z'));
      const vertices = res.d.match(/[ML]\s+[\d.-]+\s+[\d.-]+/g) || [];
      assert.strictEqual(vertices.length, 9, `Expected 9-vertex L-arrow for delta (${dc},${dr})`);
      for (const v of vertices) {
        const [, xStr, yStr] = v.split(/\s+/);
        const x = parseFloat(xStr);
        const y = parseFloat(yStr);
        assert.ok(x >= 0 && x <= 800 && y >= 0 && y <= 800, `Vertex out of 800x800 board: (${x},${y})`);
      }
    }

    const straight = ChessAssets.buildChessComArrowPath(4, 6, 4, 4);
    assert.strictEqual(straight.isKnight, false);
    assert.strictEqual((straight.d.match(/[ML]\s+[\d.-]+\s+[\d.-]+/g) || []).length, 7);

    const diagonal = ChessAssets.buildChessComArrowPath(0, 7, 7, 0);
    assert.strictEqual(diagonal.isKnight, false);
    assert.strictEqual((diagonal.d.match(/[ML]\s+[\d.-]+\s+[\d.-]+/g) || []).length, 7);
  });

  await test('Complete 31-board, 38-piece, and 7-sound Chess.com theme catalogs and move sound rules are valid', () => {
    assert.strictEqual(Object.keys(ChessAssets.BOARD_THEMES).length, 31);
    assert.strictEqual(Object.keys(ChessAssets.PIECE_SETS).length, 38);
    assert.strictEqual(Object.keys(ChessSounds.SOUND_THEMES).length, 7);

    // Ensure alias 'wood' resolves to 'dark_wood' (since /boards/wood/200.png is 403 on Chess.com CDN)
    assert.strictEqual(ChessAssets.resolveBoardThemeKey('wood'), 'dark_wood');
    assert.strictEqual(ChessAssets.resolveBoardThemeKey('wooddark'), 'burled_wood');
    assert.ok(
      ChessAssets.BOARD_THEMES.dark_wood.boardImageUrl.endsWith('/boards/dark_wood/200.png')
    );

    // Verify Chess.com sound selection priority (check -> promote -> capture -> castle -> opponent -> self)
    assert.strictEqual(ChessSounds.getSoundKeyForMove({ san: 'e4' }, { isOpponent: false }), 'move-self');
    assert.strictEqual(ChessSounds.getSoundKeyForMove({ san: 'e5' }, { isOpponent: true }), 'move-opponent');
    assert.strictEqual(ChessSounds.getSoundKeyForMove({ san: 'O-O', isCastle: 'K' }), 'castle');
    assert.strictEqual(ChessSounds.getSoundKeyForMove({ san: 'exd5', captured: 'p' }), 'capture');
    assert.strictEqual(ChessSounds.getSoundKeyForMove({ san: 'e8=Q', promotion: 'q' }), 'promote');
    assert.strictEqual(ChessSounds.getSoundKeyForMove({ san: 'Qxf7#', captured: 'p', isCheckmate: true }), 'move-check');
  });

  await test('Expected Points (WDL-blended), CAPS2 accuracy, and move classifications match Chess.com model', () => {
    assert.ok(Math.abs(AnalyzerModule.evalToWhiteExpectedPoints(0, null) - 0.5) < 0.001);
    assert.ok(AnalyzerModule.evalToWhiteExpectedPoints(400, null) > 0.8);
    assert.strictEqual(AnalyzerModule.evalToWhiteExpectedPoints(0, 2), 1.0);
    assert.strictEqual(AnalyzerModule.evalToWhiteExpectedPoints(0, -2), 0.0);

    // Dead-drawn endgame NNUE WDL damping: +120 cp with 96% draw probability stays near 0.54 (not 0.61)
    const rawDrawish = AnalyzerModule.evalToWhiteExpectedPoints(120, null, null);
    const wdlDrawish = AnalyzerModule.evalToWhiteExpectedPoints(120, null, [20, 960, 20]);
    assert.ok(wdlDrawish < rawDrawish - 0.04, `Expected WDL draw damping (${wdlDrawish} < ${rawDrawish})`);

    // Calibrated CAPS2 Win% curve: 5% win loss -> ~79%, 10% win loss -> ~63%
    const acc5 = AnalyzerModule.computeMoveAccuracy(0.55, 0.50);
    const acc10 = AnalyzerModule.computeMoveAccuracy(0.60, 0.50);
    assert.ok(acc5 >= 75 && acc5 <= 84, `Expected ~79% for 5% loss, got ${acc5}`);
    assert.ok(acc10 >= 58 && acc10 <= 68, `Expected ~63% for 10% loss, got ${acc10}`);

    // Verify playing the engine's #1 bestMoveUci is never penalized by 1-ply depth horizon drift
    const parsed = ChessCore.parsePgn('1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0');
    const moveE4 = parsed.moves[0];
    const bestCls = AnalyzerModule.classifyMove({
      move: moveE4,
      evalBefore: { cp: 35, mate: null, bestMoveUci: 'e2e4', bestMoveSan: 'e4', pvLines: [] },
      evalAfter: { cp: 10, mate: null, bestMoveUci: 'e7e5', bestMoveSan: 'e5', pvLines: [] },
      prevMoveClassification: null,
      isBookMove: false
    });
    assert.strictEqual(bestCls.key, 'best');
    assert.strictEqual(bestCls.accuracy, 100);
    assert.strictEqual(bestCls.deltaEp, 0);

    const moveNf6 = parsed.moves[5];
    const cls = AnalyzerModule.classifyMove({
      move: moveNf6,
      evalBefore: { cp: 0, mate: null, bestMoveUci: 'g7g6', bestMoveSan: 'g6', pvLines: [] },
      evalAfter: { cp: 10000, mate: 1, bestMoveUci: 'h5f7', bestMoveSan: 'Qxf7#', pvLines: [{ multipv: 1, cp: 10000, mate: 1, pvUci: ['h5f7'], pvSan: ['Qxf7#'], bestMoveUci: 'h5f7', bestMoveSan: 'Qxf7#' }] },
      prevMoveClassification: 'book',
      isBookMove: false
    });
    assert.strictEqual(cls.key, 'blunder');

    const coach = CommentaryModule.generateLocalCoachComment({
      move: moveNf6,
      classification: cls,
      evalBefore: { cp: 0, mate: null, bestMoveUci: 'g7g6', bestMoveSan: 'g6', pvLines: [{ pvUci: ['g7g6'], pvSan: ['g6'] }] },
      evalAfter: { cp: 10000, mate: 1, bestMoveUci: 'h5f7', bestMoveSan: 'Qxf7#', pvLines: [{ multipv: 1, cp: 10000, mate: 1, pvUci: ['h5f7'], pvSan: ['Qxf7#'], bestMoveUci: 'h5f7', bestMoveSan: 'Qxf7#' }] },
      opening: { eco: 'C20', name: "King's Pawn Game" }
    });
    assert.ok(coach.text.toLowerCase().includes('checkmate'), `Expected checkmate explanation, got: ${coach.text}`);
  });

  await test('Full-game analysis pipeline and HTML/JS DOM ID bindings are 100% aligned', async () => {
    const pgn = `[White "WhitePlayer"]\n[Black "BlackPlayer"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4 6. cxd4 Bb4+ 1-0`;
    const parsed = ChessCore.parsePgn(pgn);
    const pool = new EnginePoolModule.EnginePool();
    const report = await AnalyzerModule.analyzeFullGame(parsed, pool, { depth: 2, multiPv: 2 });

    assert.strictEqual(report.moves.length, 12);
    assert.ok(report.summary.accuracy.w >= 0 && report.summary.accuracy.w <= 100);
    assert.ok(report.summary.accuracy.b >= 0 && report.summary.accuracy.b <= 100);
    assert.ok(report.summary.opening.name.includes('Italian Game'));

    // Verify all getElementById calls in review-app.js exist in review.html
    const html = fs.readFileSync(path.join(ROOT, 'src/review/review.html'), 'utf8');
    const js = fs.readFileSync(path.join(ROOT, 'src/review/js/review-app.js'), 'utf8');
    const manifestRaw = fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8');
    const htmlIds = new Set(Array.from(html.matchAll(/id="([^"]+)"/g), (m) => m[1]));
    const jsIds = Array.from(js.matchAll(/getElementById\('([^']+)'\)/g), (m) => m[1]);
    const missing = jsIds.filter((id) => !htmlIds.has(id));
    assert.deepStrictEqual(missing, []);

    // Verify Gemini option is completely removed
    assert.ok(!manifestRaw.includes('generativelanguage.googleapis.com'));
    assert.ok(!html.includes('btn-ask-gemini'));
    assert.ok(!html.includes('setting-gemini-key'));
    assert.ok(!js.includes('fetchGeminiCoachComment'));
    assert.strictEqual(typeof CommentaryModule.fetchGeminiCoachComment, 'undefined');
  });

  await test('New-tab default, high-thread EnginePool (>6 threads), tactical detectors, percentiles, clock time & annotated PGN export work', async () => {
    // 1. Launch mode strictly always opens in a new browser tab (no popup windows) & auto-open is OFF by default
    assert.strictEqual(resolveOpenMode(undefined), 'tab');
    assert.strictEqual(resolveOpenMode({ openMode: 'popup' }), 'tab');
    assert.strictEqual(resolveOpenMode({ openMode: 'popup', userExplicitPopupMode: true }), 'tab');
    assert.strictEqual(shouldAutoOpenOnFinish(undefined), false);
    assert.strictEqual(shouldAutoOpenOnFinish({ autoOpenOnFinish: true }), false);
    assert.strictEqual(shouldAutoOpenOnFinish({ autoOpenOnFinish: true, userExplicitAutoOpen: true }), true);
    const swRaw = fs.readFileSync(path.join(ROOT, 'src/background/service-worker.js'), 'utf8');
    assert.ok(!swRaw.includes('windows.create'), 'Service worker must never call chrome.windows.create');

    // Verify top-right extension popup (action.default_popup) files & DOM IDs align
    const manifestObj = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    assert.strictEqual(manifestObj.action.default_popup, 'src/popup/popup.html');
    const popupHtml = fs.readFileSync(path.join(ROOT, 'src/popup/popup.html'), 'utf8');
    const popupJs = fs.readFileSync(path.join(ROOT, 'src/popup/popup.js'), 'utf8');
    const popupHtmlIds = new Set(Array.from(popupHtml.matchAll(/id="([^"]+)"/g), (m) => m[1]));
    const popupJsIds = Array.from(popupJs.matchAll(/getElementById\('([^']+)'\)/g), (m) => m[1]);
    assert.deepStrictEqual(popupJsIds.filter((id) => !popupHtmlIds.has(id)), []);
    assert.ok(!popupJs.includes('windows.create'), 'Popup must never call chrome.windows.create');

    // 2. High-thread EnginePool unlocks >6 workers (up to maxAllowedWorkers >= 16)
    const pool12 = new EnginePoolModule.EnginePool({ workers: 12 });
    assert.strictEqual(pool12.poolSize, 12);
    pool12.setPoolSize(16);
    assert.strictEqual(pool12.poolSize, 16);

    // 3. Tactical detectors: Pin, Skewer, Passed Pawn
    const gPin = new ChessCore.ChessGame('4k3/4n3/8/8/8/8/4R3/4K3 b - - 0 1');
    const pins = gPin.getPinnedPieces('b');
    assert.strictEqual(pins.length, 1);
    assert.strictEqual(pins[0].sq, 'e7');
    assert.strictEqual(pins[0].isAbsolute, true);

    const gSkewer = new ChessCore.ChessGame('4q3/8/4k3/8/8/8/4R3/4K3 b - - 0 1');
    const skewer = gSkewer.getSkeweredTargets('e2', 'w');
    assert.ok(skewer && skewer.front.type === 'k' && skewer.back.type === 'q');

    const gPassed = new ChessCore.ChessGame('4k3/8/3P4/8/8/8/8/4K3 w - - 0 1');
    const passed = gPassed.getPassedPawns('w');
    assert.strictEqual(passed.length, 1);
    assert.strictEqual(passed[0].sq, 'd6');

    // 4. Clock-time calculation per move
    const timedPgn = `[TimeControl "300+2"]\n[White "A"]\n[Black "B"]\n[Result "1-0"]\n\n1. e4 {[%clk 0:04:58.0]} e5 {[%clk 0:04:55.0]} 2. Nf3 {[%clk 0:04:50.0]} Nc6 {[%clk 0:04:50.0]} 1-0`;
    const parsedTimed = ChessCore.parsePgn(timedPgn);
    assert.strictEqual(parsedTimed.moves[0].timeSpentSec, 4);
    assert.strictEqual(parsedTimed.moves[2].timeSpentSec, 10);

    // 5. Chess.com Rating Percentile & Annotated PGN Export
    const pctHigh = AnalyzerModule.computeAccuracyPercentile(92, 1300);
    const pctMid = AnalyzerModule.computeAccuracyPercentile(75, 1300);
    assert.ok(pctHigh.percentile > 90 && pctHigh.label.startsWith('Top '));
    assert.ok(pctMid.percentile >= 45 && pctMid.percentile <= 75);

    const report = await AnalyzerModule.analyzeFullGame(parsedTimed, new EnginePoolModule.EnginePool(), { depth: 2, multiPv: 2 });
    assert.ok(report.summary.percentile && report.summary.percentile.w && report.summary.percentile.b);
    assert.strictEqual(report.summary.hasClockData, true);

    const overviewMsg = CommentaryModule.generateOverviewCoachSummary(report.summary, parsedTimed, {});
    assert.ok(overviewMsg.length > 15);

    const annotated = AnalyzerModule.exportAnnotatedPgn(report, {});
    assert.ok(annotated.includes('[%eval ') && annotated.includes('[%clk '));
  });

  await test('Streamlined popup removes second review button & Recent Games feed and wires both feature toggles', () => {
    const popupHtml = fs.readFileSync(path.join(ROOT, 'src/popup/popup.html'), 'utf8');
    const popupJs = fs.readFileSync(path.join(ROOT, 'src/popup/popup.js'), 'utf8');
    assert.ok(!popupHtml.includes('btn-open-and-analyze'), 'Second open-and-analyze button must be removed');
    assert.ok(!popupHtml.includes('recent-section'), 'Recent games scrollfeed must be removed');
    assert.ok(!popupHtml.includes('popup-recent-list'), 'Recent games list must be removed');
    assert.ok(popupHtml.includes('id="btn-open-tab"'));
    assert.ok(popupHtml.includes('id="toggle-spectator-eval"'));
    assert.ok(popupHtml.includes('id="toggle-free-puzzles"'));
    assert.ok(popupHtml.includes('id="btn-open-puzzles"'));
    assert.ok(popupJs.includes('spectatorEvalBar') && popupJs.includes('puzzlesEnabled'));
  });

  await test('6-point Spectator Eval Bar anti-cheat gate strictly blocks player games, puzzles, and computer play', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    assert.ok(manifest.permissions.includes('offscreen'), 'Manifest must include offscreen permission');
    assert.ok(fs.existsSync(path.join(ROOT, 'src/offscreen/offscreen.html')));
    assert.ok(fs.existsSync(path.join(ROOT, 'src/offscreen/offscreen.js')));

    const baseSpecCtx = {
      spectatorEvalBarEnabled: true,
      pathname: '/game/live/987654321',
      hasBoard: true,
      fen: ChessCore.START_FEN,
      hasLivePlayerControls: false,
      playingAs: null,
      gameMode: 'watching',
      loggedInUser: 'c1yq',
      whiteUsername: 'Hikaru',
      blackUsername: 'MagnusCarlsen',
      hasNativeEvalBar: false
    };

    // Genuine spectator session -> ALLOWED
    assert.strictEqual(validateSpectatorEvalAllowed(baseSpecCtx).allowed, true);

    // 1. Toggle OFF -> BLOCKED
    assert.strictEqual(
      validateSpectatorEvalAllowed({ ...baseSpecCtx, spectatorEvalBarEnabled: false }).allowed,
      false
    );
    // 2. Rated puzzles / computer / analysis routes -> BLOCKED
    assert.strictEqual(
      validateSpectatorEvalAllowed({ ...baseSpecCtx, pathname: '/puzzles/rated' }).allowed,
      false
    );
    assert.strictEqual(
      validateSpectatorEvalAllowed({ ...baseSpecCtx, pathname: '/play/computer' }).allowed,
      false
    );
    assert.strictEqual(
      validateSpectatorEvalAllowed({ ...baseSpecCtx, pathname: '/analysis/game/live/123' }).allowed,
      false
    );
    // 3. Live player controls (Resign/Abort/Draw) -> BLOCKED
    assert.strictEqual(
      validateSpectatorEvalAllowed({ ...baseSpecCtx, hasLivePlayerControls: true }).allowed,
      false
    );
    // 4. Explicit player flag -> BLOCKED (while orientation playingAs=1|2 does NOT falsely block spectating!)
    assert.strictEqual(
      validateSpectatorEvalAllowed({ ...baseSpecCtx, playingAs: 1 }).allowed,
      true,
      'Board orientation playingAs=1 must NOT falsely block spectating'
    );
    assert.strictEqual(
      validateSpectatorEvalAllowed({ ...baseSpecCtx, isUserPlayingExplicit: true }).allowed,
      false
    );
    // 5. Logged-in user matches White or Black (case-insensitive) -> BLOCKED
    assert.strictEqual(
      validateSpectatorEvalAllowed({ ...baseSpecCtx, whiteUsername: 'C1YQ' }).allowed,
      false
    );
    assert.strictEqual(
      validateSpectatorEvalAllowed({ ...baseSpecCtx, blackUsername: 'c1yq' }).allowed,
      false
    );
    // 6. Native Chess.com eval bar already visible -> BLOCKED (no duplicate)
    assert.strictEqual(
      validateSpectatorEvalAllowed({ ...baseSpecCtx, hasNativeEvalBar: true }).allowed,
      false
    );

    // Service worker URL guard (fail-closed route allowlist)
    assert.strictEqual(isBlockedSpectatorTabUrl('https://www.chess.com/game/live/12345'), false);
    assert.strictEqual(isBlockedSpectatorTabUrl('https://www.chess.com/watch'), false);
    assert.strictEqual(isBlockedSpectatorTabUrl('https://www.chess.com/tv'), false);
    assert.strictEqual(isBlockedSpectatorTabUrl('https://www.chess.com/events/2026-candidates'), false);
    assert.strictEqual(isBlockedSpectatorTabUrl('https://www.chess.com/home'), true);
    assert.strictEqual(isBlockedSpectatorTabUrl('https://www.chess.com/variants'), true);
    assert.strictEqual(isBlockedSpectatorTabUrl('https://www.chess.com/puzzles/rush'), true);
    assert.strictEqual(isBlockedSpectatorTabUrl('https://www.chess.com/play/computer'), true);
    assert.strictEqual(isBlockedSpectatorTabUrl('https://www.chess.com/analysis/game/live/1'), true);
    assert.strictEqual(isBlockedSpectatorTabUrl('https://example.com/game/live/1'), true);

    // Fail-closed content-script validator checks:
    // 7. Unknown route without watch tab -> BLOCKED
    assert.strictEqual(
      validateSpectatorEvalAllowed({ ...baseSpecCtx, pathname: '/home', gameMode: null }).allowed,
      false
    );
    // 8. Ongoing /game/live/ without logged-in user AND without explicit spectator signal -> BLOCKED
    assert.strictEqual(
      validateSpectatorEvalAllowed({
        ...baseSpecCtx,
        loggedInUser: '',
        gameMode: null,
        hasExplicitSpectatorSignal: false
      }).allowed,
      false
    );
    // 9. Ongoing /game/live/ with missing/placeholder opponent names -> BLOCKED
    assert.strictEqual(
      validateSpectatorEvalAllowed({
        ...baseSpecCtx,
        whiteUsername: '',
        blackUsername: '',
        gameMode: null
      }).allowed,
      false
    );
    // 10. Ongoing /game/live/ with verified third-party loggedInUser (even if gameMode is null) -> ALLOWED
    assert.strictEqual(
      validateSpectatorEvalAllowed({ ...baseSpecCtx, gameMode: null }).allowed,
      true
    );
    // 11. /game/<id>, logged-out guest spectating named players, and Guest-player block
    assert.strictEqual(
      validateSpectatorEvalAllowed({ ...baseSpecCtx, pathname: '/game/123456', gameMode: null }).allowed,
      true
    );
    assert.strictEqual(
      validateSpectatorEvalAllowed({
        ...baseSpecCtx,
        loggedInUser: '',
        isLoggedOut: true,
        gameMode: null,
        hasExplicitSpectatorSignal: false
      }).allowed,
      true
    );
    assert.strictEqual(
      validateSpectatorEvalAllowed({
        ...baseSpecCtx,
        loggedInUser: '',
        isLoggedOut: true,
        whiteUsername: 'Guest981241',
        gameMode: null,
        hasExplicitSpectatorSignal: false
      }).allowed,
      false
    );
  });

  await test('4,250 Lichess CC0 puzzles dataset, Puzzle Studio DOM IDs, API parser, and alternate Mate-in-1 check are valid', () => {
    const bankPath = path.join(ROOT, 'src/puzzles/data/lichess-puzzles.json');
    assert.ok(fs.existsSync(bankPath), 'Missing lichess-puzzles.json');
    const bank = JSON.parse(fs.readFileSync(bankPath, 'utf8'));
    assert.ok(bank.puzzles.length >= 4000, `Expected >=4000 puzzles, got ${bank.puzzles.length}`);
    assert.strictEqual(bank.themes.length, 34);

    // Verify all 5 rating tiers and >= 30 themes are populated
    const bandCounts = [0, 0, 0, 0, 0];
    const themeSeen = new Set();
    const ids = new Set();
    for (const [id, _fen, _moves, r, tArr] of bank.puzzles) {
      ids.add(id);
      if (r < 1000) bandCounts[0]++;
      else if (r < 1400) bandCounts[1]++;
      else if (r < 1800) bandCounts[2]++;
      else if (r < 2200) bandCounts[3]++;
      else bandCounts[4]++;
      for (const ti of tArr) themeSeen.add(ti);
    }
    assert.strictEqual(ids.size, bank.puzzles.length, 'Duplicate puzzle IDs found');
    assert.ok(bandCounts.every((c) => c >= 500), `Expected >=500 puzzles per rating band: ${bandCounts}`);
    assert.strictEqual(themeSeen.size, 34, `Expected all 34 themes populated, got ${themeSeen.size}`);

    // Replay 100 evenly-spaced puzzles through ChessCore.ChessGame
    const stride = Math.floor(bank.puzzles.length / 100);
    for (let i = 0; i < bank.puzzles.length; i += stride) {
      const [, fen, movesStr] = bank.puzzles[i];
      const g = new ChessCore.ChessGame(fen);
      for (const uci of movesStr.split(' ')) {
        assert.ok(g.move(uci), `Illegal move ${uci} in puzzle at index ${i}`);
      }
    }

    // Verify evaluatePuzzleUserMove (exact match + alternate Mate-in-1 acceptance)
    // Position: Black King h8, White King f7, White Queen g6 -> both Qg7# (g6g7) and Qh6# (g6h6) are checkmate!
    const dualMateFen = '7k/5K2/6Q1/8/8/8/8/8 w - - 0 1';
    const exactCheck = PuzzlesModule.evaluatePuzzleUserMove(dualMateFen, 'g6g7', 'g6g7');
    assert.strictEqual(exactCheck.solvedStep, true);
    assert.strictEqual(exactCheck.isAltMate, false);

    const altMateCheck = PuzzlesModule.evaluatePuzzleUserMove(dualMateFen, 'g6g7', 'g6h6');
    assert.strictEqual(altMateCheck.solvedStep, true);
    assert.strictEqual(altMateCheck.isAltMate, true);

    const wrongMoveCheck = PuzzlesModule.evaluatePuzzleUserMove(dualMateFen, 'g6g7', 'g6e6');
    assert.strictEqual(wrongMoveCheck.valid, true);
    assert.strictEqual(wrongMoveCheck.solvedStep, false);

    // Verify parseLichessApiPuzzleJson converts Lichess REST API JSON into playable setup+solution
    const mockDaily = {
      game: { pgn: 'e4 e5 Qh5 Nc6 Bc4 Nf6' },
      puzzle: { id: 'sch01', rating: 800, initialPly: 5, solution: ['h5f7'], themes: ['mateIn1'] }
    };
    const parsedDaily = PuzzlesModule.parseLichessApiPuzzleJson(mockDaily);
    assert.ok(parsedDaily);
    assert.strictEqual(parsedDaily.moves[0], 'g8f6');
    assert.strictEqual(parsedDaily.moves[1], 'h5f7');

    // Verify 100% DOM ID alignment between puzzles.html and puzzles.js
    const puzHtml = fs.readFileSync(path.join(ROOT, 'src/puzzles/puzzles.html'), 'utf8');
    const puzJs = fs.readFileSync(path.join(ROOT, 'src/puzzles/puzzles.js'), 'utf8');
    const puzHtmlIds = new Set(Array.from(puzHtml.matchAll(/id="([^"]+)"/g), (m) => m[1]));
    const puzJsIds = Array.from(puzJs.matchAll(/getElementById\('([^']+)'\)/g), (m) => m[1]);
    assert.deepStrictEqual(puzJsIds.filter((id) => !puzHtmlIds.has(id)), []);
  });

  await test('v1.7.0 QoL & features: isCheck sound, TCN clocks, storage pruning, ECO book continuations, Left Book & My Mistakes extractor', async () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    assert.strictEqual(manifest.version, '2.9.3');
    assert.ok(manifest.host_permissions.includes('https://explorer.lichess.ovh/*'));
    assert.ok(manifest.content_security_policy.extension_pages.includes('https://explorer.lichess.ovh'));

    // 1. sounds.js: move.isCheck triggers move-check even if SAN lacks '+'
    assert.strictEqual(ChessSounds.getSoundKeyForMove({ san: 'Nf7', isCheck: true }), 'move-check');

    // 2. content.js: TCN moveTimestamps -> [%clk H:MM:SS.d] -> parsed timeSpentSec
    assert.strictEqual(formatTenthsToClkTag(3000), '0:05:00.0');
    assert.strictEqual(formatTenthsToClkTag(2985), '0:04:58.5');
    assert.strictEqual(formatTenthsToClkTag(36612), '1:01:01.2');
    const builtTimedPgn = buildPgnString(
      ['e4', 'e5', 'Nf3', 'Nc6'],
      { white: { username: 'c1yq', rating: '1300' }, black: { username: 'Opp', rating: '1290' } },
      '1-0',
      { TimeControl: '300' },
      '2990,2980,2945,2910'
    );
    assert.ok(builtTimedPgn.includes('[%clk 0:04:59.0]') && builtTimedPgn.includes('[%clk 0:04:54.5]'));
    const parsedFromTcnClocks = ChessCore.parsePgn(builtTimedPgn);
    assert.strictEqual(parsedFromTcnClocks.moves.length, 4);
    assert.strictEqual(parsedFromTcnClocks.moves[0].clock, '0:04:59.0');
    assert.ok(Math.abs(parsedFromTcnClocks.moves[2].timeSpentSec - 4.5) < 0.01);

    // 3. service-worker.js: computeOrphanedGameStorageKeys prunes only stale game_* entries
    const orphans = computeOrphanedGameStorageKeys(
      {
        reviewSettings: { depth: 16 },
        latestGame: { id: 'g_latest' },
        recentGames: [{ id: 'g_keep1' }, { id: 'g_keep2' }],
        game_g_latest: { pgn: '...' },
        game_g_keep1: { pgn: '...' },
        game_g_keep2: { pgn: '...' },
        game_old_1: { pgn: '...' },
        game_old_2: { pgn: '...' }
      },
      [{ id: 'g_keep1' }, { id: 'g_keep2' }],
      { id: 'g_latest' }
    );
    assert.deepStrictEqual(orphans.sort(), ['game_old_1', 'game_old_2']);

    // 4. commentary.js: ECO book continuations & Left Book marker
    const continuations = CommentaryModule.getBookContinuations(['e4', 'e5', 'Nf3', 'Nc6']);
    assert.ok(continuations.length >= 3, 'Expected Ruy Lopez / Italian / Scotch continuations');
    const contSans = continuations.map((c) => c.san);
    assert.ok(contSans.includes('Bb5') && contSans.includes('Bc4') && contSans.includes('d4'));

    // 5. analyzer.js: Left Book detection & Personal Mistake Puzzle Extractor on Scholar's Mate blunder
    const scholarPgn = `[White "Attacker"]\n[Black "Defender"]\n[WhiteElo "1100"]\n[BlackElo "1100"]\n[Result "1-0"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0`;
    const parsedScholar = ChessCore.parsePgn(scholarPgn);
    const scholarReport = await AnalyzerModule.analyzeFullGame(
      parsedScholar,
      new EnginePoolModule.EnginePool(),
      { depth: 4, multiPv: 2 }
    );
    assert.ok(scholarReport.summary.lastBookPly >= 2);
    const extractedMistakes = AnalyzerModule.extractPersonalMistakePuzzles(
      scholarReport,
      'b',
      { white: { username: 'Attacker' }, black: { username: 'Defender' } }
    );
    assert.ok(extractedMistakes.length >= 1, 'Expected Nf6?? blunder to extract as a personal puzzle');
    const puz = extractedMistakes[0];
    assert.ok(String(puz.id).startsWith('my_'));
    assert.ok(puz.moves.length >= 2);
    const replay = new ChessCore.ChessGame(puz.fen);
    for (const uci of puz.moves) {
      assert.ok(replay.move(uci), `Extracted personal mistake puzzle had illegal move: ${uci}`);
    }

    // 6. puzzles.js: verify puzzleSessionId guards exist
    const puzJs = fs.readFileSync(path.join(ROOT, 'src/puzzles/puzzles.js'), 'utf8');
    assert.ok(puzJs.includes('puzzleSessionId'), 'Expected puzzleSessionId race guard in puzzles.js');
    assert.ok(puzJs.includes('stepSolvedHistoryTo'), 'Expected post-solve move stepping in puzzles.js');
  });

  await test('v1.8.0 Pure CPU Stockfish 19 Lite engine, 7-Piece Syzygy Tablebase, SEE move accuracy & Unlimited Eval Bar depth', async () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    assert.strictEqual(manifest.version, '2.9.3');
    assert.ok(manifest.host_permissions.includes('https://tablebase.lichess.ovh/*'));
    assert.ok(manifest.content_security_policy.extension_pages.includes('https://tablebase.lichess.ovh'));
    assert.strictEqual(fs.existsSync(path.join(ROOT, 'src/review/js/gpu-engine.js')), false, 'gpu-engine.js must be removed');
    assert.strictEqual(fs.existsSync(path.join(ROOT, 'src/review/lib/gpu-nnue-weights.json')), false, 'gpu-nnue-weights.json must be removed');

    // 1. Real StockfishUciWorker handles rapid stop() -> analyze() without UCI _ignoringUntilBestmove freeze
    const sfModPath = require.resolve(path.join(ROOT, 'src/review/lib/stockfish-19-lite-single.js'));
    delete require.cache[sfModPath];
    const sfFactory = require(sfModPath);
    const PrevWorker = global.Worker;
    global.Worker = class MockNodeWorker {
      constructor() {
        this._terminated = false;
        this._sf = sfFactory();
        this.onmessage = null;
        this.onerror = null;
        this._sf.listener = (line) => {
          if (this._terminated) return;
          setTimeout(() => {
            if (!this._terminated && this.onmessage) this.onmessage({ data: line });
          }, 0);
        };
      }
      postMessage(cmd) {
        if (this._terminated || cmd === 'quit') return;
        setTimeout(() => {
          if (!this._terminated) this._sf.processCommand(cmd);
        }, 0);
      }
      terminate() {
        this._terminated = true;
        this._sf.terminate();
      }
    };
    const uciWorker = new EnginePoolModule.StockfishUciWorker('mock-sf');
    try {
      await uciWorker.init();
      const firstPromise = uciWorker.analyze(ChessCore.START_FEN, { depth: 'infinite', unlimited: true, multiPv: 1 });
      await new Promise((r) => setTimeout(r, 80));
      uciWorker.stop();
      await firstPromise;
      const freeQueenFen = '4k3/8/8/3q4/4B3/8/P7/4K3 w - - 0 1';
      const secondRes = await uciWorker.analyze(freeQueenFen, { depth: 8, multiPv: 1, maxTimeMs: 4000 });
      assert.ok(secondRes && secondRes.bestMoveUci === 'e4d5', `Expected Bxd5 (e4d5) after stop()->analyze(), got ${secondRes?.bestMoveUci}`);
      assert.ok(secondRes.depth >= 1, `Expected real Stockfish depth >= 1 after stop(), got ${secondRes.depth}`);

      const fullMoveRes = await uciWorker.analyze(freeQueenFen, {
        depth: 3,
        depthUnit: 'moves',
        multiPv: 1,
        maxTimeMs: 4000
      });
      assert.strictEqual(fullMoveRes.depth, 3, `Expected full-move depth=3, got ${fullMoveRes.depth}`);
      assert.strictEqual(fullMoveRes.plyDepth, 6, `Expected plyDepth=6 for 3 full moves, got ${fullMoveRes.plyDepth}`);
      assert.strictEqual(fullMoveRes.moveDepth, 3);
    } finally {
      uciWorker.terminate();
      if (PrevWorker === undefined) delete global.Worker;
      else global.Worker = PrevWorker;
    }

    // 2. SEE tactical exchange & defended minor piece parity (B=300, N=300 -> zero false hanging/sacrifice)
    assert.strictEqual(ChessCore.PIECE_VALUES.n, 300);
    assert.strictEqual(ChessCore.PIECE_VALUES.b, 300);
    // Nb4 attacks Bc4, which is defended by d3 pawn -> SEE capture gain for Black is 0
    const gDefendedBishop = new ChessCore.ChessGame('r1bqk1nr/pppp1ppp/8/4p3/1nB1P3/3P1N2/PPP2PPP/RNBQK2R b KQkq - 0 4');
    assert.strictEqual(gDefendedBishop.seeCaptureGain('c4', 'b'), 0);
    assert.strictEqual(gDefendedBishop.getHangingPieces('w').some((h) => h.sq === 'c4'), false);

    // Routine Ruy Lopez 3. Bb5 must NEVER be flagged as a Brilliant sacrifice
    const parsedRuy = ChessCore.parsePgn('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0');
    const moveBb5 = parsedRuy.moves[4];
    assert.strictEqual(
      AnalyzerModule.isSoundSacrifice(
        moveBb5,
        new ChessCore.ChessGame(moveBb5.fenBefore),
        new ChessCore.ChessGame(moveBb5.fenAfter)
      ),
      false
    );

    // Equal capture trade (4. Bxc6 dxc6) must NEVER cause Coach to claim a piece was lost/hung
    const parsedExchange = ChessCore.parsePgn('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6 dxc6 1-0');
    const moveBxc6 = parsedExchange.moves[6]; // White plays Bxc6 (captures Knight)
    const clsExchange = AnalyzerModule.classifyMove({
      move: moveBxc6,
      evalBefore: { cp: 35, mate: null, bestMoveUci: 'b5a4', bestMoveSan: 'Ba4', pvLines: [{ multipv: 1, cp: 35, pvUci: ['b5a4'], pvSan: ['Ba4'] }] },
      evalAfter: { cp: -65, mate: null, bestMoveUci: 'd7c6', bestMoveSan: 'dxc6', pvLines: [{ multipv: 1, cp: -65, pvUci: ['d7c6'], pvSan: ['dxc6'], bestMoveUci: 'd7c6', bestMoveSan: 'dxc6' }] },
      prevMoveClassification: 'book',
      isBookMove: false
    });
    const coachExchange = CommentaryModule.generateLocalCoachComment({
      move: moveBxc6,
      classification: clsExchange,
      evalBefore: { cp: 35, mate: null, bestMoveUci: 'b5a4', bestMoveSan: 'Ba4', pvLines: [{ multipv: 1, cp: 35, pvUci: ['b5a4'], pvSan: ['Ba4'] }] },
      evalAfter: { cp: -65, mate: null, bestMoveUci: 'd7c6', bestMoveSan: 'dxc6', pvLines: [{ multipv: 1, cp: -65, pvUci: ['d7c6'], pvSan: ['dxc6'], bestMoveUci: 'd7c6', bestMoveSan: 'dxc6' }] },
      opening: { eco: 'C68', name: 'Ruy Lopez: Exchange Variation' }
    });
    const lowerCoach = coachExchange.text.toLowerCase();
    assert.ok(!lowerCoach.includes('loses a'), `Equal trade Bxc6 falsely described as losing material: ${coachExchange.text}`);
    assert.ok(!lowerCoach.includes('leaves your'), `Equal trade Bxc6 falsely described as hanging piece: ${coachExchange.text}`);

    // Forced single reasonable check evasion (Black Qh4+ vs Kh1/Qg2: only Kg1 avoids losing Queen) -> 'best', NOT 'great'
    const gCheck = new ChessCore.ChessGame('k7/8/8/8/7q/8/6Q1/7K w - - 0 1');
    const moveKg1 = gCheck.move('h1g1');
    const clsForcedCheck = AnalyzerModule.classifyMove({
      move: moveKg1,
      evalBefore: {
        cp: 0,
        mate: null,
        bestMoveUci: 'h1g1',
        bestMoveSan: 'Kg1',
        pvLines: [
          { multipv: 1, cp: 0, mate: null, bestMoveUci: 'h1g1', bestMoveSan: 'Kg1', pvUci: ['h1g1'] },
          { multipv: 2, cp: -900, mate: -1, bestMoveUci: 'g2h2', bestMoveSan: 'Qh2', pvUci: ['g2h2', 'h4h2'] }
        ]
      },
      evalAfter: { cp: 0, mate: null, bestMoveUci: 'h4e4', bestMoveSan: 'Qe4', pvLines: [] },
      prevMoveClassification: 'best',
      isBookMove: false
    });
    assert.strictEqual(clsForcedCheck.key, 'best', `Forced check evasion should be 'best', got '${clsForcedCheck.key}'`);

    // 3. 7-Piece Syzygy Endgame Tablebase normalization & move classification
    const kpFen = '4k3/6KP/8/8/8/8/7p/8 w - - 0 1';
    assert.strictEqual(TablebaseModule.isTablebasePosition(kpFen), true);
    assert.strictEqual(TablebaseModule.isTablebasePosition(ChessCore.START_FEN), false);
    const mockTbRaw = {
      category: 'win',
      dtz: 3,
      dtm: 15,
      moves: [
        { uci: 'h7h8q', san: 'h8=Q+', category: 'loss', dtz: -2, dtm: -14 },
        { uci: 'g7g6', san: 'Kg6', category: 'draw', dtz: 0, dtm: null }
      ]
    };
    const normTb = TablebaseModule.normalizeTablebaseData(mockTbRaw, kpFen);
    assert.ok(normTb);
    assert.strictEqual(normTb.stmScore, 2);
    assert.strictEqual(normTb.bestMoveUci, 'h7h8q');
    assert.strictEqual(normTb.moves[0].moverScore, 2);
    assert.strictEqual(normTb.moves[0].outcome, 'win');
    assert.strictEqual(normTb.moves[1].moverScore, 0);

    const gTbThrow = new ChessCore.ChessGame(kpFen);
    const moveKg6 = gTbThrow.move('g7g6');
    const clsTbBlunder = AnalyzerModule.classifyMove({
      move: moveKg6,
      evalBefore: { cp: 500, mate: null, bestMoveUci: 'h7h8q', bestMoveSan: 'h8=Q+', pvLines: [] },
      evalAfter: { cp: 0, mate: null, bestMoveUci: 'h2h1q', bestMoveSan: 'h1=Q', pvLines: [] },
      tbBefore: normTb
    });
    assert.strictEqual(clsTbBlunder.key, 'blunder', 'Throwing a 7-piece Tablebase Win into a Draw must be a Blunder');
    assert.strictEqual(clsTbBlunder.tbVerified, true);

    const gTbBest = new ChessCore.ChessGame(kpFen);
    const moveH8Q = gTbBest.move('h7h8q');
    const clsTbBest = AnalyzerModule.classifyMove({
      move: moveH8Q,
      evalBefore: { cp: 500, mate: null, bestMoveUci: 'h7h8q', bestMoveSan: 'h8=Q+', pvLines: [] },
      evalAfter: { cp: 900, mate: 7, bestMoveUci: 'e8e7', bestMoveSan: 'Ke7', pvLines: [] },
      tbBefore: normTb
    });
    assert.strictEqual(clsTbBest.key, 'best');
    assert.strictEqual(clsTbBest.accuracy, 100);

    // 4. Unlimited ('infinite') depth support & Eval Bar depth controls
    assert.strictEqual(EnginePoolModule.isUnlimitedDepthOption('infinite'), true);
    assert.strictEqual(EnginePoolModule.isUnlimitedDepthOption(0), true);
    assert.strictEqual(EnginePoolModule.isUnlimitedDepthOption(22), false);

    const reviewHtml = fs.readFileSync(path.join(ROOT, 'src/review/review.html'), 'utf8');
    const popupHtml = fs.readFileSync(path.join(ROOT, 'src/popup/popup.html'), 'utf8');
    const contentJs = fs.readFileSync(path.join(ROOT, 'src/content/content.js'), 'utf8');
    assert.ok(reviewHtml.includes('id="eval-depth-chip"') && reviewHtml.includes('id="eval-depth-menu"'));
    assert.ok(reviewHtml.includes('data-depth="infinite"'));
    assert.ok(popupHtml.includes('id="popup-eval-depth"') && !popupHtml.includes('id="popup-use-gpu"'));
    assert.ok(contentJs.includes('depth-chip') && contentJs.includes('depth-menu'));
  });

  await test('v1.9.0 CPU Worker scaling, Spectator Best-Move highlight, Masters Book & Chess.com 91.2/92.4 accuracy parity', async () => {
    // 1. Parallel CPU worker scaling (up to 24 cores / hw - 1)
    const recWorkers = EnginePoolModule.getRecommendedWorkerCount();
    assert.ok(recWorkers >= 2 && recWorkers <= 24, `Expected auto CPU workers in [2..24], got ${recWorkers}`);
    const autoPool = new EnginePoolModule.EnginePool({ workers: 'auto' });
    assert.ok(autoPool.poolSize >= 2 && autoPool.poolSize <= 24, `Expected auto poolSize in [2..24], got ${autoPool.poolSize}`);
    assert.strictEqual(autoPool.engineLabel, 'Stockfish 19 Lite');

    // 2. Spectator Best-Move square highlight & Chess.com arrow overlay (both normal & flipped)
    const knightSvg = buildSpectatorBestMoveOverlaySvgMarkup('g1f3', false);
    assert.ok(knightSvg.includes('x="600" y="700"') && knightSvg.includes('x="500" y="500"'), 'Expected borderless g1->f3 square highlights');
    assert.ok(knightSvg.includes('<path d="M '), 'Expected L-shaped Knight SVG arrow path');
    const knightFlippedSvg = buildSpectatorBestMoveOverlaySvgMarkup('g1f3', true);
    assert.ok(knightFlippedSvg.includes('x="100" y="0"') && knightFlippedSvg.includes('x="200" y="200"'), 'Expected flipped g1->f3 square highlights');
    const knightVertices = buildSpectatorArrowPath(6, 7, 5, 5).match(/[ML]\s+[\d.-]+\s+[\d.-]+/g) || [];
    assert.strictEqual(knightVertices.length, 9);

    // 3. Already-lost endgame (-750cp, epBefore < 0.10) stepping into forced mate (-M9) is NEVER a false Blunder
    const gLost = new ChessCore.ChessGame('4k3/8/8/8/8/8/4r3/4K3 w - - 0 1');
    const mvKd1 = gLost.move('e1d1');
    const clsLost = AnalyzerModule.classifyMove({
      move: mvKd1,
      evalBefore: { cp: -750, mate: null, bestMoveUci: 'e1f1', bestMoveSan: 'Kf1', pvLines: [] },
      evalAfter: { cp: -10000, mate: -9, bestMoveUci: 'e2a2', bestMoveSan: 'Ra2', pvLines: [] }
    });
    assert.notStrictEqual(clsLost.key, 'blunder', `Lost endgame move (-750cp -> -M9) must not be a blunder, got ${clsLost.key}`);

    // 4. 7-piece Syzygy Tablebase preserved outcome (diffScore === 0) does NOT force non-best moves to 'best'
    const tbWinFen = '4k3/6KP/8/8/8/8/8/8 w - - 0 1';
    const tbWinNorm = TablebaseModule.normalizeTablebaseData(
      {
        category: 'win',
        dtz: 1,
        moves: [
          { uci: 'h7h8q', san: 'h8=Q#', category: 'loss', dtz: -1, dtm: -1 },
          { uci: 'g7g6', san: 'Kg6', category: 'loss', dtz: -5, dtm: -11 }
        ]
      },
      tbWinFen
    );
    const gSlowTb = new ChessCore.ChessGame(tbWinFen);
    const mvSlowKg6 = gSlowTb.move('g7g6');
    const clsSlowTb = AnalyzerModule.classifyMove({
      move: mvSlowKg6,
      evalBefore: {
        cp: 800,
        mate: null,
        bestMoveUci: 'h7h8q',
        bestMoveSan: 'h8=Q+',
        pvLines: [
          { multipv: 1, cp: 800, mate: null, bestMoveUci: 'h7h8q', pvUci: ['h7h8q'] },
          { multipv: 2, cp: 750, mate: null, bestMoveUci: 'g7g6', pvUci: ['g7g6'] }
        ]
      },
      evalAfter: { cp: 750, mate: null, bestMoveUci: 'e8f8', bestMoveSan: 'Kf8', pvLines: [] },
      tbBefore: tbWinNorm
    });
    assert.strictEqual(clsSlowTb.key, 'good', `Expected slower winning TB move (-50cp) to be 'good' (not forced 'best'), got ${clsSlowTb.key}`);

    // 5. Transposition-aware ECO Book + Lichess Masters Book horizon probe (10 / 10 book moves = 20 plies)
    const transHit = CommentaryModule.lookupOpening(
      ['d4', 'Nf6', 'Nf3', 'e6', 'c4', 'd5', 'Nc3', 'Be7', 'Bg5', 'O-O'],
      new ChessCore.ChessGame('rnbq1rk1/ppp1bppp/4pn2/3p2B1/2PP4/2N2N2/PP2PPPP/R2QKB1R w KQ - 4 6').getFen()
    );
    assert.ok(transHit && transHit.name.includes("Queen's Gambit"), 'Expected transposition FEN lookup to match QGD');

    const ruyClosedPgn = '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Nb8 10. d4 Nbd7 11. a3 Bb7';
    const parsedRuy22 = ChessCore.parsePgn(ruyClosedPgn);
    const mockMastersFetch = async (url) => {
      const fenParam = decodeURIComponent(url.split('fen=')[1].split('&')[0]);
      const fullMove = parseInt(fenParam.split(' ')[5], 10) || 1;
      const side = fenParam.split(' ')[1];
      const plyApprox = (fullMove - 1) * 2 + (side === 'w' ? 0 : 1);
      return {
        ok: true,
        json: async () =>
          plyApprox <= 20
            ? { white: 500, draws: 800, black: 300, opening: { eco: 'C95', name: 'Ruy Lopez: Breyer' } }
            : { white: 0, draws: 0, black: 0, opening: null }
      };
    };
    const mastersHorizon = await AnalyzerModule.probeMastersBookHorizon(parsedRuy22.moves, { fetchFn: mockMastersFetch });
    assert.strictEqual(mastersHorizon.lastBookPly, 20, 'Expected Masters book horizon at exact ply 20 (10/10 book moves)');

    // 6. Chess.com CAPS2 Game Accuracy Benchmark (Herzog2012 vs ProfessionalWinner 82-move distribution: 91.2 vs 92.4)
    const buildBenchmarkMoves = (spec, epCurve) => {
      const entries = [];
      let idx = 0;
      const pushMany = (key, count, lossPct) => {
        for (let k = 0; k < count; k++) {
          const epB = epCurve(idx++);
          const epA = Math.max(0.01, epB - lossPct / 100);
          const acc = lossPct === 0 ? 100 : AnalyzerModule.computeMoveAccuracy(epB, epA);
          entries.push({ classification: { key, accuracy: acc, epBefore: epB, epAfter: epA } });
        }
      };
      pushMany('book', spec.book, 0);
      pushMany('best', 20, 0);
      pushMany('mistake', spec.mistake, 15.5);
      pushMany('inaccuracy', spec.inaccuracy, 7.5);
      pushMany('blunder', spec.blunder, 28.0);
      pushMany('great', spec.great, 0);
      pushMany('best', Math.max(0, spec.best - 20), 0);
      pushMany('excellent', spec.excellent, 1.2);
      pushMany('good', spec.good, 3.5);
      return entries;
    };

    const whiteMoves82 = buildBenchmarkMoves(
      { book: 10, great: 5, best: 37, excellent: 16, good: 8, inaccuracy: 3, mistake: 3, blunder: 0 },
      (i) => (i < 45 ? 0.52 + 0.03 * Math.sin(i * 0.4) : Math.max(0.08, 0.50 - (i - 45) * 0.012))
    );
    const blackMoves82 = buildBenchmarkMoves(
      { book: 10, great: 6, best: 35, excellent: 19, good: 7, inaccuracy: 4, mistake: 2, blunder: 0 },
      (i) => (i < 45 ? 0.48 + 0.03 * Math.cos(i * 0.4) : Math.min(0.92, 0.50 + (i - 45) * 0.012))
    );
    const whiteBenchAcc = AnalyzerModule.computePlayerGameAccuracy(whiteMoves82);
    const blackBenchAcc = AnalyzerModule.computePlayerGameAccuracy(blackMoves82);
    assert.ok(
      Math.abs(whiteBenchAcc - 91.2) <= 2.2,
      `Expected White CAPS2 accuracy near Chess.com 91.2, got ${whiteBenchAcc}`
    );
    assert.ok(
      Math.abs(blackBenchAcc - 92.4) <= 2.2,
      `Expected Black CAPS2 accuracy near Chess.com 92.4, got ${blackBenchAcc}`
    );
    assert.ok(blackBenchAcc > whiteBenchAcc, `Expected Black (${blackBenchAcc}) > White (${whiteBenchAcc})`);
  });

  await test('v2.0.0 Crisp 2x piece sprites, vector dark-mode figurines, Coach SVG, Bezier curve & CSS styling', async () => {
    // 1. Auto CPU worker scaling (up to 24 parallel workers)
    const cpuWorkers = EnginePoolModule.getRecommendedWorkerCount();
    assert.ok(cpuWorkers >= 2 && cpuWorkers <= 24, `Expected Auto CPU workers in [2..24], got ${cpuWorkers}`);

    // 2. 2x HiDPI 300px piece srcset, vector dark-mode figurines, Coach mood SVG & monotone Bezier eval curve
    const defaultUrls = ChessAssets.buildPieceUrlMapForSet('neo');
    const wpHtml = ChessAssets.getPieceHtml('P', defaultUrls);
    assert.ok(wpHtml.includes('/300/wp.png 2x'), `Expected 2x HiDPI 300px srcset in piece HTML: ${wpHtml}`);

    const wKnightFig = ChessAssets.getFigurineSvg('N', 'w', 15);
    const bQueenFig = ChessAssets.getFigurineSvg('Q', 'b', 15);
    assert.ok(wKnightFig.startsWith('<svg') && wKnightFig.includes('#f3f3f1'));
    assert.ok(bQueenFig.startsWith('<svg') && bQueenFig.includes('#2b2926') && bQueenFig.includes('#cac8c4'));

    const coachPos = ChessAssets.getCoachAvatarSvg('positive');
    const coachCrit = ChessAssets.getCoachAvatarSvg('critical');
    assert.ok(coachPos.startsWith('<svg') && coachCrit.startsWith('<svg') && coachPos !== coachCrit);

    const curve = ChessAssets.buildMonotoneEvalSvgPath([[0, 40], [100, 14], [200, 62], [400, 20]], 400, 80);
    assert.ok(curve.linePath.includes(' C ') && curve.areaPath.includes(' C '), 'Expected smooth cubic Bezier segments');

    // 3. CSS & Overview 1:1 Chess.com checks (borderless #312e2b Black boxes & #403d39 eval graph)
    const reviewCss = fs.readFileSync(path.join(ROOT, 'src/review/review.css'), 'utf8');
    assert.ok(reviewCss.includes('.drag-piece-ghost') && reviewCss.includes('.chess-figurine-svg'));
    assert.ok(reviewCss.includes('background: var(--night-raised, #403d39);'));
  });

  await test('v2.2.0 Pure CPU Stockfish, zero GPU code, Eval Bar mate fill/signs, Watch route & HTML escaping', async () => {
    // 1. Ensure ZERO GPU references or obsolete GPU files remain in src/
    const srcFilesToScan = [];
    const walkSrc = (dir) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) walkSrc(full);
        else if (/\.(js|html|css)$/.test(ent.name) && !ent.name.startsWith('stockfish-')) srcFilesToScan.push(full);
      }
    };
    walkSrc(path.join(ROOT, 'src'));
    for (const fp of srcFilesToScan) {
      const txt = fs.readFileSync(fp, 'utf8');
      assert.ok(!/(useGpu|gpuEngine|webgpu|webgl2|gpuActive)/i.test(txt), `Unexpected GPU reference in ${path.relative(ROOT, fp)}`);
    }

    // 2. Service worker Watch-tab allowance (/play/online blocked unless isWatchTabActive) & additional spectator routes
    assert.strictEqual(isBlockedSpectatorTabUrl('https://www.chess.com/play/online'), true);
    assert.strictEqual(isBlockedSpectatorTabUrl('https://www.chess.com/play/online', { isWatchTabActive: true }), false);
    assert.strictEqual(isBlockedSpectatorTabUrl('https://www.chess.com/game/123456'), false);
    assert.strictEqual(isBlockedSpectatorTabUrl('https://www.chess.com/tournament/live/1'), false);
    assert.strictEqual(isBlockedSpectatorTabUrl('https://www.chess.com/play/arena/1'), false);

    const contentSrc = fs.readFileSync(path.join(ROOT, 'src/content/content.js'), 'utf8');
    assert.ok(
      contentSrc.includes("host.className = 'clgr-spectator-eval-host'") &&
      contentSrc.includes("host.style.setProperty('position', 'fixed', 'important')"),
      'Expected inline fixed-positioning failsafe on .clgr-spectator-eval-host'
    );

    // 3. Service worker waitForOffscreenReady returns false when never ponged + OFFSCREEN_IDLE_MS
    const timedOutReady = await waitForOffscreenReady(2, async () => null);
    assert.strictEqual(timedOutReady, false, 'Expected waitForOffscreenReady to return false on ping timeout');
    const swSrc = fs.readFileSync(path.join(ROOT, 'src/background/service-worker.js'), 'utf8');
    assert.ok(OFFSCREEN_IDLE_MS === 45000 && swSrc.includes('bumpOffscreenIdleTimer(OFFSCREEN_IDLE_MS)'));
    assert.ok(swSrc.includes('setTrackedSpectatorTabId') && swSrc.includes('sender.id !== chrome.runtime.id'));

    // 4. HTML escaping + Eval Bar unsigned labels & Best Move ON/OFF toggles
    const reviewHtml = fs.readFileSync(path.join(ROOT, 'src/review/review.html'), 'utf8');
    const reviewSrc = fs.readFileSync(path.join(ROOT, 'src/review/js/review-app.js'), 'utf8');
    const popupHtml = fs.readFileSync(path.join(ROOT, 'src/popup/popup.html'), 'utf8');
    const popupJs = fs.readFileSync(path.join(ROOT, 'src/popup/popup.js'), 'utf8');
    const puzSrc = fs.readFileSync(path.join(ROOT, 'src/puzzles/puzzles.js'), 'utf8');
    assert.ok(reviewSrc.includes('function escapeHtml(') && reviewSrc.includes("document.createElement('img')"));
    assert.ok(reviewSrc.includes('.replace(/^[+-]/, \'\')'), 'Expected unsigned Eval Bar score label formatting');
    assert.ok(puzSrc.includes('function escapeHtml('));
    const depthMenuIdx = reviewHtml.indexOf('id="eval-depth-menu"');
    const bestToggleIdx = reviewHtml.indexOf('id="eval-best-move-toggle"');
    assert.ok(depthMenuIdx !== -1 && bestToggleIdx > depthMenuIdx, 'Expected eval-best-move-toggle inside #eval-depth-menu');
    assert.ok(reviewSrc.includes('state.settings.showBestMove !== false'), 'Expected Review Studio best-move arrow gated on showBestMove');
    assert.ok(popupHtml.includes('id="toggle-eval-best-move"'), 'Expected popup Best Move toggle');
    assert.ok(popupJs.includes('spectatorShowBestMove:') && !popupJs.includes('showBestMove:'), 'Spectator settings must preserve the studio arrow preference');

    // 5. Fast analyzer Stage 0 pre-prune builds fenHints with isBook (without downgrading shared forced-reply fenAfter)
    let seenOptions = null;
    const mockPool = {
      useFallback: true,
      async analyzeBatch(fens, opts) {
        seenOptions = opts;
        const m = new Map();
        for (const f of fens) m.set(f, { cp: 20, mate: null, pvLines: [] });
        return m;
      }
    };
    const gPgn = ChessCore.parsePgn('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0');
    await AnalyzerModule.analyzeFullGame(gPgn, mockPool, {
      depth: 8,
      enableTablebase: false,
      enableMastersBook: false,
      twoPassVerify: false
    });
    assert.ok(seenOptions?.fenHints instanceof Map && seenOptions.fenHints.get(gPgn.startFen)?.isBook === true);

    // 6. Forced-mate sacrifices (e.g. Morphy's 16. Qb8+!!) classify as 'brilliant' while non-mating epBefore=0.95 stays 'best'
    const operaPgn = ChessCore.parsePgn(
      '1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0'
    );
    const qb8Move = operaPgn.moves[30];
    assert.strictEqual(qb8Move.san, 'Qb8+');
    const qb8Cls = AnalyzerModule.classifyMove({
      move: qb8Move,
      prevMove: operaPgn.moves[29],
      evalBefore: {
        cp: 3000,
        mate: 2,
        bestMoveUci: qb8Move.uci,
        pvLines: [
          { bestMoveUci: qb8Move.uci, mate: 2, cp: 3000 },
          { bestMoveUci: 'd7e6', mate: null, cp: 320 }
        ]
      },
      evalAfter: { cp: 3000, mate: 1, pvLines: [] },
      prevMoveClassification: 'best',
      isBookMove: false
    });
    assert.strictEqual(qb8Cls.key, 'brilliant', `Expected Morphy 16. Qb8+ mating sacrifice to classify as brilliant, got ${qb8Cls.key}`);

    const nonMatingCls = AnalyzerModule.classifyMove({
      move: qb8Move,
      prevMove: operaPgn.moves[29],
      evalBefore: {
        cp: 850,
        mate: null,
        bestMoveUci: qb8Move.uci,
        pvLines: [
          { bestMoveUci: qb8Move.uci, mate: null, cp: 850 },
          { bestMoveUci: 'd7e6', mate: null, cp: 320 }
        ]
      },
      evalAfter: { cp: 850, mate: null, pvLines: [] },
      prevMoveClassification: 'best',
      isBookMove: false
    });
    assert.strictEqual(nonMatingCls.key, 'best', `Expected non-mating sacrifice at epBefore>=0.88 to classify as best, got ${nonMatingCls.key}`);
  });

  await test('v2.3.0 Player Stats (W/L/D, Accuracy, Device, Account Age, All-Time Loader & Popup wiring)', () => {
    const psJsPath = path.join(ROOT, 'src/content/player-stats.js');
    const psCssPath = path.join(ROOT, 'src/content/player-stats.css');
    assert.ok(fs.existsSync(psJsPath), 'Missing src/content/player-stats.js');
    assert.ok(fs.existsSync(psCssPath), 'Missing src/content/player-stats.css');

    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    const isolatedEntry = manifest.content_scripts.find((cs) => cs.world === 'ISOLATED');
    assert.ok(isolatedEntry?.js?.includes('src/content/player-stats.js'));
    assert.ok(isolatedEntry?.css?.includes('src/content/player-stats.css'));

    const swSrc = fs.readFileSync(path.join(ROOT, 'src/background/service-worker.js'), 'utf8');
    assert.ok(swSrc.includes('src/content/player-stats.js') && swSrc.includes('src/content/player-stats.css'));

    const psSrc = fs.readFileSync(psJsPath, 'utf8');
    assert.ok(psSrc.includes('data-clgr-ui'), 'Expected data-clgr-ui tagging on injected Player Stats DOM');
    assert.ok(!/(useGpu|gpuEngine|webgpu|webgl2|gpuActive)/i.test(psSrc));

    const PlayerStats = require(psJsPath);
    // 1. Settings normalization & fallback defaults
    const norm = PlayerStats.normalizePlayerStatsSettings({
      enabled: false,
      gameModes: ['blitz', 'invalid_mode'],
      timeInterval: 'bad',
      scoreOrder: 'wdl',
      pillSize: 'large',
      statsStyle: 'pill'
    });
    assert.strictEqual(norm.enabled, false);
    assert.deepStrictEqual(norm.gameModes, ['bullet', 'blitz', 'rapid']);
    assert.strictEqual(norm.timeInterval, 'last 12 hours');
    assert.strictEqual(norm.scoreOrder, 'wdl');
    assert.strictEqual(norm.pillSize, 'large');
    assert.strictEqual(norm.statsStyle, 'pill');

    // 2. Supported Chess.com routes
    assert.strictEqual(PlayerStats.isSupportedPlayerStatsPath('/game/live/12345'), true);
    assert.strictEqual(PlayerStats.isSupportedPlayerStatsPath('/play/online'), true);
    assert.strictEqual(PlayerStats.isSupportedPlayerStatsPath('/play/arena/42'), true);
    assert.strictEqual(PlayerStats.isSupportedPlayerStatsPath('/watch'), true);
    assert.strictEqual(PlayerStats.isSupportedPlayerStatsPath('/puzzles/rated'), false);

    // 3. Result, TimeClass & Hydrate mapping
    assert.strictEqual(PlayerStats.normalizeResult('WIN'), 'win');
    assert.strictEqual(PlayerStats.normalizeResult('AGREED_DRAW'), 'draw');
    assert.strictEqual(PlayerStats.normalizeResult('RESIGNED'), 'loss');
    assert.strictEqual(PlayerStats.normalizeTimeClass('TIME_CLASS_CLASSICAL'), 'rapid');
    assert.strictEqual(PlayerStats.normalizeTimeClass('TIME_CLASS_HYPERBULLET'), 'bullet');

    const hydrated = [
      PlayerStats.hydrateGameEntry({
        game: {
          legacyId: 'g1',
          endedAt: '2026-12-01T10:00:00Z',
          timeClass: 'TIME_CLASS_BLITZ',
          chessGame: {
            whitePlayer: {
              displayName: 'Hikaru',
              result: 'WIN',
              client: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0'
            },
            blackPlayer: {
              displayName: 'OpponentA',
              result: 'RESIGNED',
              client: 'Chesscom-iOS (iPhone; iOS 18.1)'
            }
          }
        },
        analysisMetadata: {
          whitePlayerMetadata: { accuracy: 94.4 },
          blackPlayerMetadata: { accuracy: 81.2 }
        }
      }),
      PlayerStats.hydrateGameEntry({
        game: {
          legacyId: 'g2',
          endedAt: '2026-12-01T09:00:00Z',
          timeClass: 'TIME_CLASS_BLITZ',
          chessGame: {
            whitePlayer: { displayName: 'OpponentB', result: 'STALEMATE' },
            blackPlayer: { displayName: 'Hikaru', result: 'STALEMATE' }
          }
        }
      }),
      PlayerStats.hydrateGameEntry({
        game: {
          legacyId: 'g3',
          endedAt: '2026-12-01T08:00:00Z',
          timeClass: 'TIME_CLASS_RAPID',
          chessGame: {
            whitePlayer: { displayName: 'OpponentC', result: 'WIN' },
            blackPlayer: { displayName: 'Hikaru', result: 'CHECKMATE' }
          }
        },
        analysisMetadata: {
          blackPlayerMetadata: { accuracy: 85.0 }
        }
      })
    ];
    assert.strictEqual(hydrated[0].mode, 'blitz');
    const agg = PlayerStats.aggregateWindowStats(hydrated, 'hikaru', ['blitz', 'rapid']);
    assert.strictEqual(agg.wins, 1);
    assert.strictEqual(agg.draws, 1);
    assert.strictEqual(agg.losses, 1);
    assert.strictEqual(agg.games, 3);
    assert.strictEqual(agg.analyzedGames, 2);
    assert.strictEqual(agg.accuracy, 90);
    assert.strictEqual(agg.device.platform, 'pc');
    assert.ok(agg.device.details.includes('Windows') && agg.device.details.includes('Chrome'));

    // 4. Device parsing (phone vs pc) & Account Age warnings
    const phone = PlayerStats.parseClientDevice('ChessCom (iPhone; iOS 18.1; Safari)');
    assert.strictEqual(phone.platform, 'phone');
    assert.ok(phone.details.includes('iPhone'));

    const now = Date.UTC(2026, 11, 2);
    assert.strictEqual(PlayerStats.computeAccountAge(now - 5 * 86400000, now).level, 'critical');
    assert.strictEqual(PlayerStats.computeAccountAge(now - 45 * 86400000, now).level, 'warning');
    assert.strictEqual(PlayerStats.computeAccountAge(now - 200 * 86400000, now).level, undefined);
    assert.strictEqual(PlayerStats.formatRelativeAge(0), 'today');
    assert.strictEqual(PlayerStats.formatRelativeAge(1), '1 day');
    assert.strictEqual(PlayerStats.formatRelativeAge(400), '13 months');
    assert.strictEqual(PlayerStats.formatRelativeAge(800), '2 years');

    // 5. Popup HTML & JS wiring
    const popupHtml = fs.readFileSync(path.join(ROOT, 'src/popup/popup.html'), 'utf8');
    const popupJs = fs.readFileSync(path.join(ROOT, 'src/popup/popup.js'), 'utf8');
    assert.ok(popupHtml.includes('id="toggle-player-stats"') && popupHtml.includes('id="popup-stats-interval"'));
    assert.ok(popupJs.includes('playerStatsSettings') && popupJs.includes('playerStatsEnabled'));

    // 6. Full-move depth helpers, sleek bottom-right floating UI, Spectator reqId guard & px sizing
    assert.strictEqual(EnginePoolModule.movesToPlies(18), 36);
    assert.strictEqual(EnginePoolModule.pliesToMoves(36), 18);
    const contentCss = fs.readFileSync(path.join(ROOT, 'src/content/content.css'), 'utf8');
    assert.ok(contentCss.includes('bottom: 16px !important;') && contentCss.includes('right: 16px !important;'));
    const contentJs = fs.readFileSync(path.join(ROOT, 'src/content/content.js'), 'utf8');
    assert.ok(contentJs.includes('msg.requestId === activeSpectatorReqId'));
    const psCss = fs.readFileSync(psCssPath, 'utf8');
    assert.ok(!/\brem\b/i.test(psCss) && psCss.includes('12px'));
    assert.ok(psSrc.includes("credentials: 'include'"));
  });

  await test('v2.4.0: Streaks/Form/Sparkline, H2H, Play vs Stockfish Skill Level, Recent Library & Lichess Export', async () => {
    const psJsPath = path.join(ROOT, 'src/content/player-stats.js');
    const psCssPath = path.join(ROOT, 'src/content/player-stats.css');
    const PlayerStats = require(psJsPath);

    // 1. PlayerStats settings defaults & overrides for v2.4.0 toggles
    const defNorm = PlayerStats.normalizePlayerStatsSettings({});
    assert.strictEqual(defNorm.showStreak, true);
    assert.strictEqual(defNorm.showH2h, true);
    const customNorm = PlayerStats.normalizePlayerStatsSettings({ showStreak: false, showH2h: false });
    assert.strictEqual(customNorm.showStreak, false);
    assert.strictEqual(customNorm.showH2h, false);

    // 2. computeFormAndStreak: hot/cold streaks, chronological recentForm, rating sparkline & score fallback
    const winStreakGames = [
      { id: 'w4', endTime: 4000, mode: 'blitz', white: { username: 'Hero', result: 'win', rating: 1542 }, black: { username: 'OppA', result: 'loss', rating: 1510 } },
      { id: 'w3', endTime: 3000, mode: 'blitz', white: { username: 'OppB', result: 'loss', rating: 1520 }, black: { username: 'Hero', result: 'win', rating: 1534 } },
      { id: 'w2', endTime: 2000, mode: 'blitz', white: { username: 'Hero', result: 'win', rating: 1526 }, black: { username: 'OppC', result: 'loss', rating: 1500 } },
      { id: 'w1', endTime: 1000, mode: 'blitz', white: { username: 'OppD', result: 'win', rating: 1515 }, black: { username: 'Hero', result: 'loss', rating: 1518 } }
    ];
    const formWin = PlayerStats.computeFormAndStreak(winStreakGames, 'hero', ['blitz', 'rapid']);
    assert.strictEqual(formWin.streak.type, 'win');
    assert.strictEqual(formWin.streak.count, 3);
    assert.strictEqual(formWin.streak.isHot, true);
    assert.strictEqual(formWin.streak.isCold, false);
    // Oldest -> newest chronological order so rightmost is latest win
    assert.deepStrictEqual(formWin.recentForm.map((g) => g.result), ['loss', 'win', 'win', 'win']);
    assert.strictEqual(formWin.sparkline.kind, 'rating');
    assert.strictEqual(formWin.sparkline.mode, 'blitz');
    assert.deepStrictEqual(formWin.sparkline.points, [1518, 1526, 1534, 1542]);
    assert.strictEqual(formWin.sparkline.delta, 24);

    const lossStreakGames = [
      { id: 'l3', endTime: 3000, mode: 'rapid', white: { username: 'Hero', result: 'loss' }, black: { username: 'Opp1', result: 'win' } },
      { id: 'l2', endTime: 2000, mode: 'rapid', white: { username: 'Opp2', result: 'win' }, black: { username: 'Hero', result: 'loss' } },
      { id: 'l1', endTime: 1000, mode: 'rapid', white: { username: 'Hero', result: 'loss' }, black: { username: 'Opp3', result: 'win' } }
    ];
    const formLoss = PlayerStats.computeFormAndStreak(lossStreakGames, 'HERO', ['rapid']);
    assert.strictEqual(formLoss.streak.type, 'loss');
    assert.strictEqual(formLoss.streak.count, 3);
    assert.strictEqual(formLoss.streak.isCold, true);
    assert.strictEqual(formLoss.sparkline.kind, 'score');
    assert.deepStrictEqual(formLoss.sparkline.points, [-1, -2, -3]);
    assert.strictEqual(formLoss.sparkline.delta, -3);

    // 3. computeHeadToHead: exact W/L/D, dedupe by id, newest-first order, self-exclusion
    const h2hGames = [
      { id: '101', endTime: 1000, mode: 'blitz', white: { username: 'c1yq', result: 'win' }, black: { username: 'Rival99', result: 'loss' } },
      { id: '101', endTime: 1000, mode: 'blitz', white: { username: 'c1yq', result: 'win' }, black: { username: 'Rival99', result: 'loss' } },
      { id: '102', endTime: 2000, mode: 'blitz', white: { username: 'Rival99', result: 'draw' }, black: { username: 'c1yq', result: 'draw' } },
      { id: '103', endTime: 3000, mode: 'rapid', white: { username: 'Rival99', result: 'win' }, black: { username: 'c1yq', result: 'loss' } },
      { id: '104', endTime: 4000, mode: 'blitz', white: { username: 'c1yq', result: 'win' }, black: { username: 'OtherUser', result: 'loss' } }
    ];
    const h2h = PlayerStats.computeHeadToHead(h2hGames, 'C1YQ', 'rival99');
    assert.strictEqual(h2h.wins, 1);
    assert.strictEqual(h2h.draws, 1);
    assert.strictEqual(h2h.losses, 1);
    assert.strictEqual(h2h.total, 3);
    assert.strictEqual(h2h.games.length, 3);
    assert.strictEqual(h2h.games[0].id, '103');
    assert.strictEqual(h2h.games[0].url, 'https://www.chess.com/game/live/103');
    assert.strictEqual(PlayerStats.computeHeadToHead(h2hGames, 'c1yq', 'c1yq').total, 0);

    // 4. PLAY_ENGINE_PRESETS, Skill Level reset & real Stockfish 19 Lite WASM Skill Level 8 test
    assert.ok(EnginePoolModule.PLAY_ENGINE_PRESETS.casual && EnginePoolModule.PLAY_ENGINE_PRESETS.club);
    assert.ok(EnginePoolModule.PLAY_ENGINE_PRESETS.advanced && EnginePoolModule.PLAY_ENGINE_PRESETS.max);
    assert.strictEqual(EnginePoolModule.PLAY_ENGINE_PRESETS.max.skillLevel, 20);
    const poolSrc = fs.readFileSync(path.join(ROOT, 'src/review/js/engine-pool.js'), 'utf8');
    assert.ok(poolSrc.includes('configuredSkillLevel') && poolSrc.includes('setoption name Skill Level value'));

    const sfModPath = require.resolve(path.join(ROOT, 'src/review/lib/stockfish-19-lite-single.js'));
    delete require.cache[sfModPath];
    const sfFactory = require(sfModPath);
    const PrevWorker = global.Worker;
    global.Worker = class MockNodeWorkerSkill {
      constructor() {
        this._terminated = false;
        this._sf = sfFactory();
        this.onmessage = null;
        this.onerror = null;
        this._sf.listener = (line) => {
          if (this._terminated) return;
          setTimeout(() => {
            if (!this._terminated && this.onmessage) this.onmessage({ data: line });
          }, 0);
        };
      }
      postMessage(cmd) {
        if (this._terminated || cmd === 'quit') return;
        setTimeout(() => {
          if (!this._terminated) this._sf.processCommand(cmd);
        }, 0);
      }
      terminate() {
        this._terminated = true;
        this._sf.terminate();
      }
    };
    const pool = new EnginePoolModule.EnginePool({ stockfishPath: 'mock-sf' });
    try {
      const casualRes = await pool.analyzeSingle(ChessCore.START_FEN, {
        depth: 6,
        depthUnit: 'plies',
        skillLevel: 8,
        multiPv: 1,
        maxTimeMs: 3000
      });
      assert.ok(casualRes && /^[a-h][1-8][a-h][1-8]/.test(casualRes.bestMoveUci), `Expected legal move at Skill Level 8, got ${casualRes?.bestMoveUci}`);
      assert.strictEqual(pool.liveWorker.configuredSkillLevel, 8);
      assert.strictEqual(pool.cache.size, 0, 'Custom Skill Level evaluations must not pollute analysis cache');

      const fullRes = await pool.analyzeSingle(ChessCore.START_FEN, {
        depth: 6,
        depthUnit: 'plies',
        multiPv: 1,
        maxTimeMs: 3000
      });
      assert.ok(fullRes && /^[a-h][1-8][a-h][1-8]/.test(fullRes.bestMoveUci));
      assert.strictEqual(pool.liveWorker.configuredSkillLevel, 20, 'Expected Skill Level reset to 20 for standard analysis');
      assert.ok(pool.cache.size >= 1, 'Expected standard full-strength evaluation to cache cleanly');
    } finally {
      pool.terminateAll();
      if (PrevWorker === undefined) delete global.Worker;
      else global.Worker = PrevWorker;
    }

    // 5. DOM ID alignment across review.html & review-app.js + v2.4.0 UI markers
    const reviewHtml = fs.readFileSync(path.join(ROOT, 'src/review/review.html'), 'utf8');
    const reviewJs = fs.readFileSync(path.join(ROOT, 'src/review/js/review-app.js'), 'utf8');
    const reviewHtmlIds = new Set(Array.from(reviewHtml.matchAll(/id="([^"]+)"/g), (m) => m[1]));
    const reviewJsIds = Array.from(reviewJs.matchAll(/getElementById\('([^']+)'\)/g), (m) => m[1]);
    assert.deepStrictEqual(
      reviewJsIds.filter((id) => !reviewHtmlIds.has(id)),
      [],
      'Found getElementById IDs in review-app.js missing from review.html'
    );
    for (const reqId of [
      'play-engine-banner',
      'btn-play-vs-engine',
      'btn-open-lichess',
      'btn-overview-lichess',
      'btn-header-library',
      'recent-filter-bar'
    ]) {
      assert.ok(reviewHtmlIds.has(reqId), `Expected #${reqId} in review.html`);
    }

    // 6. 30-game slice + plyDepth forwarding in service-worker.js, zero rem & viewport clamp in player-stats.css,
    // numeric H2H URL / Unix-seconds hydrateGameEntry, banner placement in review.html, and popup startup order
    const swSrc = fs.readFileSync(path.join(ROOT, 'src/background/service-worker.js'), 'utf8');
    assert.ok(swSrc.includes('createGameLibrary'), 'Expected serialized game library in service-worker.js');
    assert.ok(swSrc.includes('plyDepth: message.plyDepth'), 'Expected plyDepth forwarding in SPECTATOR_EVAL_UPDATE');

    const psCss = fs.readFileSync(psCssPath, 'utf8');
    assert.ok(!/\brem\b/i.test(psCss), 'player-stats.css must not use rem units');
    assert.ok(psCss.includes('max-height: calc(100vh - 16px)'), 'Expected tooltip viewport max-height clamp');

    const psSrc = fs.readFileSync(psJsPath, 'utf8');
    assert.ok(psSrc.includes('settings.showH2h !== false'), 'Expected tooltip to gate H2H on showH2h');
    assert.ok(psSrc.includes('win.innerHeight - tr.height - 8'), 'Expected tooltip bottom viewport clamp');

    const nonNumH2h = PlayerStats.computeHeadToHead(
      [{ id: 'uuid-abc', endTime: 5000, mode: 'blitz', white: { username: 'c1yq', result: 'win' }, black: { username: 'Rival99', result: 'loss' } }],
      'c1yq',
      'Rival99'
    );
    assert.strictEqual(nonNumH2h.games[0].url, '', 'Non-numeric H2H game ID must not produce broken /game/live URL');

    const unixSecHydrated = PlayerStats.hydrateGameEntry({
      game: {
        legacyId: '777',
        endedAt: 1700000000,
        timeClass: 'TIME_CLASS_BLITZ',
        chessGame: {
          whitePlayer: { displayName: 'A', result: 'WIN' },
          blackPlayer: { displayName: 'B', result: 'RESIGNED' }
        }
      }
    });
    assert.strictEqual(unixSecHydrated.endTime, 1700000000000, 'Expected Unix-seconds endedAt to scale to ms');

    assert.ok(reviewHtmlIds.has('active-mode-banners'), 'Expected #active-mode-banners container in review.html');
    const bannersIdx = reviewHtml.indexOf('id="active-mode-banners"');
    const coachWrapIdx = reviewHtml.indexOf('id="coach-section-wrap"');
    const playBannerIdx = reviewHtml.indexOf('id="play-engine-banner"');
    assert.ok(
      bannersIdx !== -1 && coachWrapIdx !== -1 && playBannerIdx > bannersIdx && playBannerIdx < coachWrapIdx,
      'Expected #play-engine-banner inside #active-mode-banners before #coach-section-wrap'
    );

    const popupSrc = fs.readFileSync(path.join(ROOT, 'src/popup/popup.js'), 'utf8');
    assert.ok(
      /await\s+loadQuickSettings\(\);\s*await\s+inspectCurrentChessComTab\(\);/.test(popupSrc),
      'Expected popup to await loadQuickSettings() before inspectCurrentChessComTab()'
    );

    const walkSrc = (dir) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) walkSrc(full);
        else if (/\.(js|html|css)$/.test(ent.name) && !ent.name.startsWith('stockfish-')) {
          const txt = fs.readFileSync(full, 'utf8');
          assert.ok(!/(useGpu|gpuEngine|webgpu|webgl2|gpuActive)/i.test(txt), `Unexpected GPU ref in ${full}`);
        }
      }
    };
    walkSrc(path.join(ROOT, 'src'));
  });

  await test('Firefox / LibreWolf MV3 manifest, Xray-safe bridge serialization, local Event-Page Stockfish fallback & popup permissions', () => {
    const chromeManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    const ffManifestPath = path.join(ROOT, 'manifest.firefox.json');
    assert.ok(fs.existsSync(ffManifestPath), 'Missing manifest.firefox.json');
    const ffManifest = JSON.parse(fs.readFileSync(ffManifestPath, 'utf8'));

    assert.strictEqual(ffManifest.manifest_version, 3);
    assert.strictEqual(ffManifest.version, chromeManifest.version);
    assert.strictEqual(ffManifest.browser_specific_settings?.gecko?.id, 'chesscom-local-review@c1yq.github.io');
    assert.strictEqual(ffManifest.browser_specific_settings?.gecko?.strict_min_version, '128.0');
    assert.ok(Array.isArray(ffManifest.permissions) && !ffManifest.permissions.includes('offscreen'));
    assert.deepStrictEqual(ffManifest.background?.scripts, [
      'src/review/js/chess.js',
      'src/review/js/engine-worker.js',
      'src/review/js/engine-pool.js',
      'src/offscreen/offscreen.js',
      'src/review/js/game-library.js',
      'src/live-games.js',
      'src/background/favorites.js',
      'src/background/service-worker.js'
    ]);
    assert.ok(ffManifest.content_security_policy?.extension_pages?.includes("'wasm-unsafe-eval'"));
    for (const rel of [
      ...(ffManifest.background?.scripts || []),
      ...Object.values(ffManifest.icons || {})
    ]) {
      assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing Firefox manifest asset: ${rel}`);
    }

    // Xray compartment serialization in page-bridge.js + JSON parsing in content.js
    const bridgeSrc = fs.readFileSync(path.join(ROOT, 'src/content/page-bridge.js'), 'utf8');
    const contentSrc = fs.readFileSync(path.join(ROOT, 'src/content/content.js'), 'utf8');
    assert.ok(bridgeSrc.includes('JSON.stringify(detail)'), 'Expected JSON serialization in page-bridge.js for Firefox Xray safety');
    assert.ok(contentSrc.includes("typeof detail === 'string'") && contentSrc.includes('JSON.parse(detail)'), 'Expected string detail JSON parsing in content.js');

    // Event-page local spectator Stockfish bridge without chrome.offscreen
    const offscreenSrc = fs.readFileSync(path.join(ROOT, 'src/offscreen/offscreen.js'), 'utf8');
    const swSrc = fs.readFileSync(path.join(ROOT, 'src/background/service-worker.js'), 'utf8');
    assert.ok(offscreenSrc.includes('__CLGR_LOCAL_SPECTATOR_ENGINE__'), 'Expected global local spectator bridge in offscreen.js');
    assert.ok(
      swSrc.includes('getLocalSpectatorEngine') && swSrc.includes('forwardSpectatorEvalToTab'),
      'Expected Firefox event-page spectator routing in service-worker.js'
    );

    // One-click Firefox MV3 host permissions prompt in popup
    const popupHtml = fs.readFileSync(path.join(ROOT, 'src/popup/popup.html'), 'utf8');
    const popupJs = fs.readFileSync(path.join(ROOT, 'src/popup/popup.js'), 'utf8');
    assert.ok(popupHtml.includes('id="permission-card"') && popupHtml.includes('id="btn-grant-permissions"'));
    assert.ok(popupJs.includes('chrome.permissions.request') && popupJs.includes('checkHostPermissions'));

    // Build output validation (dist/firefox/manifest.json + .xpi + .zip archive entry integrity)
    const buildScript = path.join(ROOT, 'scripts/build-packages.js');
    assert.ok(fs.existsSync(buildScript), 'Missing scripts/build-packages.js');
    assert.ok(fs.existsSync(path.join(ROOT, 'dist/firefox/manifest.json')), 'Missing dist/firefox/manifest.json (run node scripts/build-packages.js)');
    const xpiName = `chesscom-local-review-v${chromeManifest.version}-firefox.xpi`;
    const zipName = `chesscom-local-review-v${chromeManifest.version}.zip`;
    assert.ok(fs.existsSync(path.join(ROOT, xpiName)), `Missing ${xpiName}`);
    assert.ok(fs.existsSync(path.join(ROOT, zipName)), `Missing ${zipName}`);

    if (process.platform === 'win32') {
      const { execFileSync } = require('child_process');
      for (const arcPath of [path.join(ROOT, xpiName), path.join(ROOT, zipName)]) {
        const psCheck = `
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$z = [System.IO.Compression.ZipFile]::OpenRead('${arcPath.replace(/'/g, "''")}')
try {
  $names = $z.Entries | ForEach-Object { $_.FullName }
  Write-Output ($names -join "\`n")
} finally {
  $z.Dispose()
}
`;
        const entryLines = execFileSync('powershell.exe', ['-NoProfile', '-Command', psCheck], { encoding: 'utf8' })
          .trim()
          .split(/\r?\n/);
        assert.ok(entryLines.includes('manifest.json'), `${path.basename(arcPath)} must contain root manifest.json, got: ${entryLines.slice(0, 5)}`);
        assert.ok(entryLines.includes('LICENSE'), 'Missing project license');
        assert.ok(entryLines.includes('src/background/service-worker.js'), `${path.basename(arcPath)} missing src/background/service-worker.js`);
        assert.ok(entryLines.includes('src/review/js/game-library.js'), 'Missing shared game library');
        assert.ok(entryLines.every((n) => !n.includes('\\')), `${path.basename(arcPath)} must not contain backslashes`);
      }
    }
  });

  await test('Auto-watch live-game extractors parse Chess.com presence and gamelist payloads safely', () => {
    const presSame = {
      users: [{
        id: '0cc8840c-4853-11e4-8020-000000000000',
        activity: 'playing',
        activityContext: { games: [{ id: 'uuid-1', numericId: 188644396780 }] }
      }]
    };
    assert.strictEqual(findNextGameIdInPresence(presSame, '188644396780'), null);

    const presNext = {
      users: [{
        id: '0cc8840c-4853-11e4-8020-000000000000',
        activity: 'playing',
        activityContext: {
          games: [
            { id: 'uuid-1', numericId: 188644396780 },
            { id: 'uuid-2', numericId: 188644500123 }
          ]
        }
      }]
    };
    assert.strictEqual(findNextGameIdInPresence(presNext, '188644396780'), '188644500123');
    assert.strictEqual(findNextGameIdInPresence({ users: [{ activity: 'idle', activityContext: {} }] }, '188644396780'), null);
    assert.strictEqual(findNextGameIdInPresence(null, '188644396780'), null);

    const gamelist = [
      { legacyId: 188644396780, players: [{ username: 'Hikaru' }, { username: 'Opponent1' }] },
      { legacyId: 188644555999, players: [{ username: 'DanielNaroditsky' }, { username: 'hikaru' }] }
    ];
    assert.strictEqual(findLiveGameIdInGamelist(gamelist, 'HIKARU', '188644396780'), '188644555999');
    assert.strictEqual(findLiveGameIdInGamelist(gamelist, 'NobodyHere', '188644396780'), null);
    assert.strictEqual(findLiveGameIdInGamelist([], 'Hikaru', '188644396780'), null);
  });

  await test('View Puzzle Best Move helper and DOM bindings in Puzzles Studio and Game Review Retry are valid', () => {
    const puzzle = {
      id: 'best_move_test',
      fen: '7k/5K2/6Q1/8/8/8/8/8 w - - 0 1',
      moves: ['g6g7']
    };
    const best = PuzzlesModule.getPuzzleBestMoveForStep(puzzle, 0, puzzle.fen);
    assert.ok(best, 'Expected getPuzzleBestMoveForStep to resolve a move');
    assert.strictEqual(best.uci, 'g6g7');
    assert.strictEqual(best.san, 'Qg7#');
    assert.strictEqual(best.from, 'g6');
    assert.strictEqual(best.to, 'g7');
    assert.strictEqual(PuzzlesModule.getPuzzleBestMoveForStep(puzzle, 5, puzzle.fen), null);

    const puzzlesHtml = fs.readFileSync(path.join(ROOT, 'src/puzzles/puzzles.html'), 'utf8');
    assert.ok(puzzlesHtml.includes('id="btn-best-move"'), 'Missing #btn-best-move in puzzles.html');
    assert.ok(puzzlesHtml.includes('id="btn-post-best-move"'), 'Missing #btn-post-best-move in puzzles.html');

    const reviewHtml = fs.readFileSync(path.join(ROOT, 'src/review/review.html'), 'utf8');
    assert.ok(reviewHtml.includes('id="btn-retry-best-move"'), 'Missing #btn-retry-best-move in review.html');
  });

  await test('Eye-Care Night Dark Mode, single Stockfish 19 engine, full CPU worker scaling & bug fixes are valid', () => {
    // 1. Extra engines removed; Stockfish 19 Lite is sole engine while full CPU scaling (hw - 1 up to 24) works
    assert.strictEqual(fs.existsSync(path.join(ROOT, 'src/review/lib/lozza.js')), false, 'lozza.js must not be bundled');
    assert.strictEqual(EnginePoolModule.ENGINE_CATALOG, undefined);
    const pool = new EnginePoolModule.EnginePool({ workers: 'auto' });
    assert.strictEqual(pool.engineLabel, 'Stockfish 19 Lite');
    assert.ok(pool.poolSize >= 2 && pool.poolSize <= 24);

    // 2. Custom Dark Board & Pieces CSS (replaces ONLY board & pieces, never changes website theme)
    const nightCss = buildChessComNightModeCss();
    assert.ok(nightCss.includes('--theme-board-style-image: url("data:image/svg+xml'), 'Expected custom dark board SVG variable');
    assert.ok(nightCss.includes('--theme-piece-set-wp:') && nightCss.includes('--theme-piece-set-bk:'), 'Expected all 12 custom dark piece variables');
    assert.ok(nightCss.includes('.piece.wp') && nightCss.includes('.piece.bk'), 'Expected direct piece class overrides');
    assert.ok(
      !nightCss.includes('--theme-background-color') &&
      !nightCss.includes('.sidebar-component') &&
      !nightCss.includes('.clock-white'),
      'Dark board/pieces mode must NOT modify website theme'
    );

    const nightBoardUri = ChessAssets.getNightDarkBoardDataUri({ nightTheme: 'slate' });
    const nightPieceMap = ChessAssets.buildNightDarkPieceUrlMap();
    assert.ok(nightBoardUri.startsWith('data:image/svg+xml') && nightBoardUri.includes('%235d6675') && nightBoardUri.includes('%23272c35'));
    assert.strictEqual(Object.keys(nightPieceMap).length, 12);
    assert.ok(Object.values(nightPieceMap).every((u) => u.startsWith('data:image/svg+xml')));

    const popupHtml = fs.readFileSync(path.join(ROOT, 'src/popup/popup.html'), 'utf8');
    const reviewHtml = fs.readFileSync(path.join(ROOT, 'src/review/review.html'), 'utf8');
    assert.ok(popupHtml.includes('id="toggle-night-mode"') && !popupHtml.includes('id="popup-engine"'));
    assert.ok(reviewHtml.includes('id="setting-night-mode"') && !reviewHtml.includes('value="lozza-11"'));

    // 3. Exact 8x8 spectator overlay grid rect snapping
    const mockInnerCoords = {
      getBoundingClientRect: () => ({ left: 120.5, top: 80.25, width: 640, height: 640, right: 760.5, bottom: 720.25 })
    };
    const mockWrapperBoard = {
      matches: () => false,
      querySelector: (sel) => (sel.includes('wc-chess-board') ? {
        matches: () => true,
        querySelector: (s2) => (s2.includes('svg.coordinates') ? mockInnerCoords : null),
        getBoundingClientRect: () => ({ left: 100, top: 80, width: 660, height: 660, right: 760, bottom: 740 })
      } : null),
      getBoundingClientRect: () => ({ left: 90, top: 70, width: 680, height: 700, right: 770, bottom: 770 })
    };
    assert.deepStrictEqual(getExactBoardGridRect(mockWrapperBoard), {
      left: 120.5,
      top: 80.25,
      width: 640,
      height: 640,
      right: 760.5,
      bottom: 720.25
    });

    // 4. Bug fixes verification (Personal Mistake createdAt timestamp, non-destructive arrow refresh, Retry moves unit)
    const reviewAppSrc = fs.readFileSync(path.join(ROOT, 'src/review/js/review-app.js'), 'utf8');
    const puzzlesJsSrc = fs.readFileSync(path.join(ROOT, 'src/puzzles/puzzles.js'), 'utf8');
    assert.ok(reviewAppSrc.includes('function refreshBoardArrowsOnly()'), 'Expected non-destructive refreshBoardArrowsOnly()');
    assert.ok(reviewAppSrc.includes('state.retrySolved'), 'Expected double-solve guard in Retry Mistake');
    assert.ok(!puzzlesJsSrc.includes('dragPieceCode'), 'Expected dragPieceCode typo fixed to dragPieceChar');
  });

  await require('./regressions.js')(test);

  if (failed > 0) {
    console.error(`\nVerification completed with ${failed} failure(s) (${passed} passed).`);
    process.exit(1);
  } else {
    console.log(`\nALL ${passed} VERIFICATION TESTS PASSED.`);
    process.exit(0);
  }
}

runAll();
