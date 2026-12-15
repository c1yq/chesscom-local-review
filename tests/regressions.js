'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const content = require('../src/content/content.js');
const { validateReviewPayload } = require('../src/background/service-worker.js');
const { AllTimeAccuracyLoader } = require('../src/content/player-stats.js');
const { ChessGame, parsePgn, START_FEN } = require('../src/review/js/chess.js');
const { StockfishUciWorker } = require('../src/review/js/engine-pool.js');
const {
  computeReportCacheKey, createGameLibrary, personalSide, personalOutcome
} = require('../src/review/js/game-library.js');

function fixture() {
  const data = { game_stale: {}, reviewSettings: { depth: 8 } };
  const change = createGameLibrary({
    get: async (keys) => structuredClone(Object.fromEntries(keys.map((k) => [k, data[k]]))),
    getKeys: async () => Object.keys(data),
    set: async (values) => Object.assign(data, structuredClone(values)),
    remove: async (keys) => keys.forEach((key) => delete data[key])
  });
  const payload = { isFinished: true, pgn: '1. e4 e5 1-0', result: '1-0', gameSignature: 'game1' };
  const meta = { cachedOpening: 'Open Game', cachedAccuracy: { w: 81, b: 76 }, cachedRating: { w: 1400, b: 1300 } };
  return { data, change, payload, meta };
}

module.exports = async function regressions(test) {
  await test('Finished review requires a real result and rejects conflicting tokens', () => {
    for (const hint of ['hasGameOverModal', 'hasGameReviewCta', 'mainWorldGameOver', 'callbackGameOver', 'isAnalysisUrl']) {
      const gate = content.validateGameIsFinished({ [hint]: true, result: null });
      assert.equal(gate.allowed, false);
      assert.equal(gate.result, null);
    }
    const pgn = '[Result "0-1"]\n\n1. e4 e5 ';
    for (const [result, tail] of [['1-0', '0-1'], ['0-1', '1-0'], ['0-1', '*']]) {
      assert.equal(validateReviewPayload({ isFinished: true, pgn: pgn + tail, result }).ok, false);
    }
    assert.equal(content.validateGameIsFinished({ result: '0-1' }).result, '0-1');
    assert.equal(content.validateGameIsFinished({ result: '0-1', isUserPlayingExplicit: true }).allowed, false);
    assert.equal(content.ensureTerminalResultInPgn(pgn + '*', '1-0'), '');
    assert.equal(content.ensureTerminalResultInPgn(pgn + '0-1', '0-1'), pgn + '0-1');
  });

  await test('MAIN bridge serializes active player flags separately from board orientation', () => {
    const source = fs.readFileSync(require.resolve('../src/content/page-bridge.js'), 'utf8');
    for (const playing of [true, false]) {
      const board = { game: { getOptions: () => ({ playingAs: 2, isUserPlaying: playing }) } };
      let detail;
      const window = {
        location: { pathname: '/watch' }, addEventListener() {},
        dispatchEvent(event) { detail = JSON.parse(event.detail); }
      };
      vm.runInNewContext(source, {
        window, setTimeout() {}, clearTimeout() {},
        document: { querySelectorAll: () => [board], querySelector: () => null, addEventListener() {} },
        CustomEvent: class { constructor(type, data) { this.detail = data.detail; } }
      });
      assert.equal(detail.isUserPlayingExplicit, playing);
      const gate = content.validateSpectatorEvalAllowed({
        ...detail, pathname: '/watch', hasBoard: true, fen: START_FEN
      });
      assert.equal(gate.allowed, !playing);
    }
  });

  await test('Report cache distinguishes complete move histories, starting positions and depth', () => {
    const base = '[White "Alice"]\n[Black "Bob"]\n[Result "1-0"]\n\n' +
      '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 ';
    const a = parsePgn(base + 'd6 1-0');
    const b = parsePgn(base + 'O-O 1-0');
    const key = computeReportCacheKey(a, 8);
    assert.notEqual(key, computeReportCacheKey(b, 8));
    assert.notEqual(key, computeReportCacheKey({ ...a, startFen: b.finalFen }, 8));
    assert.notEqual(key, computeReportCacheKey(a, 12));
    assert.equal(key, computeReportCacheKey(structuredClone(a), 8));
  });

  await test('Skill play follows final Stockfish bestmove even when PV 1 differs', async () => {
    const worker = new StockfishUciWorker('mock');
    worker.ready = true;
    worker.worker = { postMessage(cmd) {
      if (!cmd.startsWith('go ')) return;
      queueMicrotask(() => {
        worker._handleLine('info depth 6 multipv 1 score cp 28 nodes 1200 pv e2e4 e7e5');
        worker._handleLine('bestmove d2d4 ponder d7d5');
      });
    } };
    const res = await worker.analyze(START_FEN, { skillLevel: 2, depth: 6, multiPv: 1 });
    assert.equal(res.pvLines[0].bestMoveUci, 'e2e4');
    assert.equal(res.bestMoveUci, 'd2d4');
    assert.equal(res.bestMoveSan, 'd4');
  });

  await test('Accuracy samples 600 unique games across two pages, including archive fallback', async () => {
    const originalFetch = global.fetch;
    try {
      for (const known of [true, false]) {
        const pages = [];
        global.fetch = async (url, opts) => {
          if (url.endsWith('/stats')) {
            return { ok: true, json: async () => known ? { chess_blitz: { record: { win: 6000 } } } : {} };
          }
          if (!opts?.body) return { ok: true, text: async () => 'profile-header-container" data-user-uuid="123"' };
          const { page, pageSize } = JSON.parse(opts.body).criteria;
          pages.push([page, pageSize]);
          const hydratedGames = Array.from({ length: pageSize }, (_, i) => {
            const id = (page - 1) * pageSize + i;
            return {
              game: { legacyId: id, timeClass: 'TIME_CLASS_BLITZ', chessGame: {
                whitePlayer: { displayName: 'Alice', result: 'WIN' },
                blackPlayer: { displayName: 'Bob', result: 'RESIGNED' }
              } },
              analysisMetadata: { whitePlayerMetadata: { accuracy: id < 500 ? 80 : 50 } }
            };
          });
          return { ok: true, json: async () => ({ hydratedGames, pagination: { totalSize: 6000 } }) };
        };
        const loader = new AllTimeAccuracyLoader('Alice');
        await loader.whenReady();
        await loader.run(loader.generation);
        assert.equal(loader.status, 'done');
        assert.deepEqual(pages, [[1, 500], [2, 500]]);
        const stats = loader.result.modes.blitz;
        assert.equal(stats.games, 600);
        assert.equal(stats.sum / stats.analyzed, 75);
      }
    } finally { global.fetch = originalFetch; }
  });

  await test('Reopening preserves review metadata, including concurrent saves and the 30 game limit', async () => {
    const { change, data, payload, meta } = fixture();
    const id = await change({ action: 'save', payload });
    await Promise.all([
      change({ action: 'summary', payload: { ...payload, id }, meta }),
      change({ action: 'save', payload })
    ]);
    assert.equal(data.recentGames.length, 1);
    for (const game of [data.recentGames[0], data.latestGame, data['game_' + id]]) {
      assert.equal(game.id, id);
      for (const key of Object.keys(meta)) assert.deepEqual(game[key], meta[key]);
    }
    await Promise.all(Array.from({ length: 31 }, (_, i) =>
      change({ action: 'save', payload: { ...payload, pgn: 'game ' + i } })));
    assert.equal(data.recentGames.length, 30);
    assert.equal(Object.keys(data).filter((k) => k.startsWith('game_')).length, 30);
    assert.equal(data['game_' + id], undefined);
  });

  await test('Deleting the latest game and clearing the library cannot restore removed games', async () => {
    const { data, change, payload, meta } = fixture();
    const id = await change({ action: 'save', payload });
    const second = await change({ action: 'save', payload: { ...payload, pgn: '1. d4 d5 1-0' } });
    await change({ action: 'remove', payload: { id: second } });
    assert.equal(data.latestGame.id, id);
    data.cachedReportsBySig = { old: {} };
    await change({ action: 'clear' });
    await change({ action: 'summary', payload: { ...payload, id }, meta });
    assert.deepEqual(data, { recentGames: [], reviewSettings: { depth: 8 } });
  });

  await test('Player identity determines results regardless of orientation and excludes spectators', () => {
    const players = { white: { username: 'Alice' }, black: { username: 'Bob' } };
    for (const orientation of ['white', 'black']) {
      const game = { orientation, result: '0-1', players, userColor: content.resolveUserColor('BOB', players) };
      assert.equal(personalSide(game), 'b');
      assert.equal(personalOutcome(game), 'win');
      assert.equal(personalOutcome(game, 'alice'), 'loss');
      assert.equal(personalOutcome(game, 'Spectator'), 'other');
      assert.equal(personalOutcome({ ...game, userColor: null }), 'other');
    }
  });

  await test('Swing alerts require one legal forward ply, including captures and castling', () => {
    const adjacent = content.isConsecutivePosition;
    const game = new ChessGame();
    const fens = [START_FEN];
    for (const move of ['e4', 'a6', 'e5', 'd5', 'exd6', 'cxd6', 'Nf3', 'Nf6', 'Be2', 'e6', 'O-O']) {
      const next = game.move(move).fenAfter;
      assert.equal(adjacent(fens.at(-1), next), true, move);
      fens.push(next);
    }
    assert.equal(adjacent(fens[0], fens[3]), false);
    assert.equal(adjacent(fens[2], fens[1]), false);
    assert.equal(adjacent(fens[0], fens[3].replace(/ 2$/, ' 1')), false);
    assert.equal(adjacent(fens[0], 'bad fen'), false);
  });

  await test('Both packaged backgrounds load and route save, summary and clear messages', async () => {
    const path = require('node:path');
    for (const browser of ['chrome', 'firefox']) {
      const root = path.resolve(__dirname, '../dist', browser);
      const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
      const manifest = JSON.parse(read('manifest.json'));
      const listeners = [];
      const data = {};
      const runtime = {
        getURL: (file) => 'extension://test/' + file,
        onInstalled: { addListener() {} },
        onMessage: { addListener: (fn) => listeners.push(fn) }
      };
      const local = {
        async get(keys) { return structuredClone(keys ? Object.fromEntries(keys.map((k) => [k, data[k]])) : data); },
        async set(obj) { Object.assign(data, structuredClone(obj)); },
        async remove(keys) { keys.forEach((k) => delete data[k]); }
      };
      const context = vm.createContext({ chrome: { runtime, storage: { local } }, URL, setTimeout, clearTimeout });
      context.self = context;
      const run = (file) => vm.runInContext(read(file), context, { filename: file });
      if (manifest.background.service_worker) {
        context.importScripts = (file) => run(path.join(path.dirname(manifest.background.service_worker), file));
        run(manifest.background.service_worker);
      } else {
        context.window = context;
        manifest.background.scripts.forEach(run);
      }
      const sender = { url: runtime.getURL('src/review/review.html?gameId=1') };
      const send = (msg) => new Promise((resolve, reject) => {
        if (!listeners.some((fn) => fn(msg, sender, resolve))) reject(new Error('Missing handler ' + msg.type));
      });
      const { payload, meta } = fixture();
      const saved = await send({ type: 'SAVE_FINISHED_GAME', payload });
      assert.equal(saved.ok, true);
      const type = 'UPDATE_REVIEW_LIBRARY';
      const summary = await send({ type, action: 'summary', payload: { ...payload, id: saved.gameId }, meta });
      assert.equal(summary.ok, true);
      assert.equal(data.latestGame.cachedOpening, meta.cachedOpening);
      const cleared = await send({ type, action: 'clear' });
      assert.equal(cleared.ok, true);
      assert.equal(data.latestGame, undefined);
      assert.equal(data.recentGames.length, 0);
    }
  });

  await test('All five night boards and piece sets render consistently across surfaces', () => {
    const night = require('../src/night.js');
    const assets = require('../src/review/js/pieces.js');
    const boards = new Set();
    for (const nightTheme of ['lunar', 'grove', 'iris', 'copper', 'slate']) {
      const settings = { nightTheme, nightDarkMode: true };
      const uri = assets.getNightDarkBoardDataUri(settings);
      boards.add(uri);
      const css = content.buildChessComNightModeCss(settings);
      assert.ok(css.includes(uri));
      const pieces = assets.buildNightDarkPieceUrlMap(settings);
      assert.equal(new Set(Object.values(pieces)).size, 12);
      for (const sprite of Object.values(pieces)) assert.ok(css.includes(sprite));
      const boardOnly = content.buildChessComNightModeCss({ ...settings, nightKeepPieces: true });
      assert.ok(boardOnly.includes(uri) && !boardOnly.includes('--theme-piece-set-') && !boardOnly.includes('.piece.'));
      assert.notEqual(uri, night.board({ ...settings, nightBrightness: 75 }));
      assert.deepEqual(pieces, night.pieces({ ...settings, nightBrightness: 75 }));
    }
    assert.equal(boards.size, 5);
    assert.equal(night.options({ nightTheme: 'constructor' }).nightTheme, 'lunar');
    assert.equal(night.options({ nightBrightness: 500 }).nightBrightness, 120);
    const root = { dataset: {}, style: { setProperty() {} } };
    night.apply(root, { nightDarkMode: true, nightTheme: 'iris' });
    assert.equal(root.dataset.night, 'iris');
    night.apply(root, { nightDarkMode: false });
    assert.equal(root.dataset.night, undefined);
  });

  await test('Both manifests and all three interfaces load their night dependencies before use', () => {
    const path = require('node:path');
    for (const browser of ['chrome', 'firefox']) {
      const root = path.resolve(__dirname, '../dist', browser);
      const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
      const scripts = JSON.parse(read('manifest.json')).content_scripts.find((s) => s.world === 'ISOLATED').js;
      assert.ok(scripts.includes('src/night.js') && scripts.indexOf('src/night.js') < scripts.indexOf('src/content/content.js'));
      for (const surface of ['popup', 'review', 'puzzles']) {
        const html = read('src/' + surface + '/' + surface + '.html');
        const sources = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
        assert.deepEqual(sources.slice(0, 2), ['../night.js', '../night-editor.js']);
        assert.ok(html.includes('href="../night.css"'));
        for (const source of sources) assert.ok(read('src/' + surface + '/' + source).length);
      }
    }
  });

  await test('Time pressure uses the previous clock for the same player and handles gaps', () => {
    const { clockPressure } = require('../src/review/js/analyzer.js');
    const moves = parsePgn('1. e4 {[%clk 0:00:30]} e5 {[%clk 0:00:45]} 2. Nf3 Nc6 {[%clk 0:00:09]} 3. Bc4 Bc5 1-0').moves;
    for (const m of moves) m.classification = { key: 'mistake' };
    const { w, b } = clockPressure(moves);
    assert.deepEqual([w.timed, w.low, b.timed, b.low], [1, 1, 2, 1]);
    assert.deepEqual(w.errors.map((e) => [e.move.ply, e.seconds]), [[3, 30]]);
    assert.deepEqual(b.errors.map((e) => e.move.ply), [6]);
    assert.equal(clockPressure(moves, 10).w.low, 0);
    assert.equal(clockPressure(moves, 60).b.low, 2);
    moves[5].classification.key = 'best';
    assert.equal(clockPressure(moves).b.errors.length, 0);
    assert.equal(clockPressure(parsePgn('1. e4 e5 1-0').moves).w.timed, 0);
  });

  await test('Night sprites preserve smooth scaling for normal pieces and promotions', () => {
    const night = require('../src/night.js');
    const assets = require('../src/review/js/pieces.js');
    for (const nightTheme of Object.keys(night.themes)) {
      const urls = night.pieces({ nightTheme });
      const css = content.buildChessComNightModeCss({ nightTheme });
      for (const [ch, uri] of Object.entries(urls)) {
        const svg = decodeURIComponent(uri.slice(uri.indexOf(',') + 1));
        assert.match(svg, /width="1024" height="1024" viewBox="0 0 64 64"/);
        assert.match(svg, /shape-rendering="geometricPrecision"/);
        assert.doesNotMatch(svg, /<image|<filter|<text/);
        assert.ok(assets.getPieceHtml(ch, urls).includes(uri));
        const code = (ch === ch.toLowerCase() ? 'b' : 'w') + ch.toLowerCase();
        const rule = css.split('\n').find(line => line.includes('.promotion-piece.' + code + ' '));
        assert.ok(rule.includes('.piece.' + code) && rule.includes(uri));
        assert.ok(rule.includes('image-rendering: auto !important'));
        assert.ok(rule.includes('background-size: 100% 100% !important'));
        assert.ok(!rule.includes('filter:'));
      }
      assert.ok(!content.buildChessComNightModeCss({ nightTheme, nightKeepPieces: true }).includes('image-rendering:'));
    }
  });

  await test('Superseded searches report their actual depth and cannot enter the cache', async () => {
    const { EnginePool } = require('../src/review/js/engine-pool.js');
    const pool = new EnginePool();
    const worker = new StockfishUciWorker('mock');
    worker.ready = true;
    pool.init = async () => {};
    pool._ensureLiveWorker = async () => worker;
    let started;
    const running = new Promise(resolve => { started = resolve; });
    worker.worker = { postMessage(cmd) {
      if (cmd === 'stop') queueMicrotask(() => worker._handleLine('bestmove e2e4'));
      if (cmd === 'go depth 16') started();
      if (cmd === 'go depth 6') queueMicrotask(() => {
        worker._handleLine('info depth 6 multipv 1 score cp 24 nodes 340 pv d2d4 d7d5');
        worker._handleLine('bestmove d2d4');
      });
    } };
    const first = pool.analyzeSingle(START_FEN, { depth: 16 });
    await running;
    const second = pool.analyzeSingle(START_FEN, { depth: 6 });
    const old = await first;
    assert.equal(old.aborted, true);
    assert.equal(old.plyDepth, 0);
    assert.equal((await second).bestMoveUci, 'd2d4');
    assert.equal(pool.cache.size, 1);
    const partial = await pool.analyzeSingle(START_FEN, { depth: 12, maxTimeMs: 10 });
    assert.equal(partial.timedOut, true);
    assert.equal(partial.depth, 0);
    assert.equal(pool.cache.size, 1);
  });

  await test('Rush countdown catches up after delayed timer callbacks without ending early', () => {
    const { rushSecondsRemaining } = require('../src/puzzles/puzzles.js');
    for (const seconds of [180, 300]) {
      const start = 471.75;
      const end = start + seconds * 1000;
      assert.equal(rushSecondsRemaining(end, start), seconds);
      assert.equal(rushSecondsRemaining(end, start + 61250), seconds - 61);
      assert.equal(rushSecondsRemaining(end, end - 0.1), 1);
      assert.equal(rushSecondsRemaining(end, end), 0);
      assert.equal(rushSecondsRemaining(end, end + 62000), 0);
    }
  });
};
