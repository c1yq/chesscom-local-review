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

  await test('Last move labels follow castling, promotion and captures but clear on jumps', () => {
    const { moveBetweenPositions } = require('../src/review/js/chess.js');
    const line = parsePgn('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6 dxc6 5. O-O *');
    for (const move of line.moves) {
      const match = moveBetweenPositions(move.fenBefore, move.fenAfter);
      assert.equal(match.san, move.san);
      assert.equal(match.fromSq, move.fromSq);
      assert.equal(match.toSq, move.toSq);
    }
    const before = '7k/P7/8/8/8/8/8/K7 w - - 0 1';
    const promotion = new ChessGame(before).move('a7a8n');
    assert.equal(moveBetweenPositions(before, promotion.fenAfter).uci, 'a7a8n');
    assert.equal(moveBetweenPositions(START_FEN, line.finalFen), null);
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
        onStartup: { addListener() {} },
        onMessage: { addListener: (fn) => listeners.push(fn) }
      };
      const local = {
        async get(keys) { return structuredClone(keys ? Object.fromEntries(keys.map((k) => [k, data[k]])) : data); },
        async set(obj) { Object.assign(data, structuredClone(obj)); },
        async remove(keys) { keys.forEach((k) => delete data[k]); }
      };
      const hook = { addListener() {} };
      const context = vm.createContext({ chrome: {
        runtime, storage: { local, onChanged: hook },
        permissions: { onAdded: hook, onRemoved: hook },
        alarms: { onAlarm: hook }
      }, URL, setTimeout, clearTimeout });
      context.self = context;
      const run = (file) => vm.runInContext(read(file), context, { filename: file });
      if (manifest.background.service_worker) {
        context.importScripts = (...files) => files.forEach(file => run(path.join(path.dirname(manifest.background.service_worker), file)));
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

  await test('Custom night colors, flat boards, coordinates and shadows stay independent', () => {
    const night = require('../src/night.js');
    const custom = {
      nightCustom: true, nightLight: '#aabbcc', nightDark: '#112233', nightMark: '#ff8811',
      nightGradient: false, nightCoordinates: false, nightShadow: 'off'
    };
    const colors = night.palette(custom);
    assert.equal(colors.light, '#aabbcc');
    assert.equal(colors.dark, '#112233');
    assert.equal(colors.highlight, '#ff881172');
    const flat = decodeURIComponent(night.board(custom));
    assert.ok(flat.includes('#112233') && !flat.includes('offset=".48"'));
    assert.notEqual(night.board(custom), night.board({ ...custom, nightGradient: true }));
    assert.notEqual(night.pieces(custom).Q, night.pieces({ ...custom, nightShadow:'bold' }).Q);
    assert.match(content.buildChessComNightModeCss(custom), /visibility: hidden/);
    assert.equal(night.options({nightLight:'bad'}).nightLight, night.themes.lunar[1]);
  });

  await test('Repetition ignores unusable en passant targets and preserves actual FEN', () => {
    const game = new ChessGame();
    const history = [game.getFen()];
    for (const move of ['e4','Nf6','Nf3','Ng8','Ng1','Nf6','Nf3','Ng8','Ng1']) {
      assert.ok(game.move(move));
      history.push(game.getFen());
    }
    assert.ok(history[1].includes(' e3 '));
    assert.ok(game.isThreefoldRepetition());
    assert.ok(game.isThreefoldRepetition(history));
    assert.ok(!game.isThreefoldRepetition(history.slice(2)));
    for (const [fen, legal] of [
      ['4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', true],
      ['k3r3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', false],
      ['4k3/8/8/4P3/8/8/8/4K3 w - d6 0 1', false],
      ['4k3/8/8/8/3Pp3/8/8/4K3 b - d3 0 1', true]
    ]) {
      const probe = new ChessGame(fen);
      assert.equal(probe.getRepetitionKey() === probe.getPositionKey(), legal);
      assert.equal(probe.getFen(), fen);
      assert.equal(probe.legalMoves().some(m => m.isEnPassant), legal);
    }
    assert.ok(new ChessGame('7k/8/8/8/8/4b3/8/K1B3B1 w - - 0 1').isInsufficientMaterial());
    assert.ok(!new ChessGame('7k/8/8/8/8/3b4/8/K1B3B1 w - - 0 1').isInsufficientMaterial());
  });

  await test('Auto-Watch and alerts skip completed games, daily games and mismatched accounts', () => {
    const { liveId, topId } = require('../src/live-games.js');
    const invalid = [{isDaily:true},{isFinished:true},{type:'computer'},{status:'completed'},
      {result:'0-1'},{status:'aborted'},{isGameOver:true},{gameType:'daily'},{isAborted:true}];
    const games = [...invalid, {}, {}].map((flags, i) => ({
      ...flags, numericId: 100000+i, legacyId: 100000+i, players: [{username:'Alice'}]
    }));
    const current = String(games.at(-2).numericId);
    const next = String(games.at(-1).numericId);
    const users = [{uuid:'other',activityContext:{games:[{numericId:555555}]}},
      {userUuid:'alice',activityContext:{games}}];
    assert.equal(content.findNextGameIdInPresence({users}, current, 'alice'), next);
    assert.equal(content.findLiveGameIdInGamelist(games, 'Alice', current), next);
    assert.equal(liveId({users}, 'alice'), current);
    assert.equal(liveId({users}, 'missing'), null);
    assert.equal(topId(games, 'alice'), current);
  });

  await test('Favorite lookups reject other accounts, invalid games and duplicate names', () => {
    const { names, liveId, topId } = require('../src/background/favorites.js');
    assert.deepEqual(names(['Alpha', 'ALPHA', 'not valid', 44, 'Queen']), ['alpha','queen']);
    const data = { users: [
      { uuid:'one', activityContext: { games:[{numericId:'123456789'}] } },
      { uuid:'two', activityContext: { games:[{numericId:'456789', isDaily:true}, {numericId:'abc'}, {numericId:'123987'}] } }
    ] };
    assert.equal(liveId(data, 'other'), null);
    assert.equal(liveId(data, 'two'), '123987');
    const game = {legacyId: 456789, players:[{username:'Alpha'}]};
    assert.equal(topId([game], 'alpha'), '456789');
    assert.equal(topId([{...game, status:'aborted'}], 'alpha'), null);
    assert.equal(topId([{...game, isDaily:true}], 'alpha'), null);
  });

  await test('Favorites need permission, notify once per game and open the correct URL', async () => {
    const data = { watchFavorites: ['alice','bob'], watchAlerts: false };
    const hook = { addListener() {} };
    let onMessage, onClick, url, activated, focused, granted = false;
    let liveGame = 12345678;
    const openTabs = [];
    const notices = [];
    const chrome = {
      runtime: { getURL: path => 'test://extension/' + path, onInstalled: hook, onStartup: hook,
        onMessage: { addListener(fn) { onMessage = fn; } } },
      storage: { local: { get: async () => structuredClone(data),
        set: async patch => Object.assign(data, structuredClone(patch)) }, onChanged: hook },
      notifications: { onClicked: { hasListener: () => false, addListener(fn) { onClick = fn; } },
        create: async id => notices.push(id) },
      permissions: { onAdded: hook, onRemoved: hook, contains: async () => granted },
      alarms: { onAlarm: hook }, tabs: {
        query: async () => openTabs, create: opts => { url = opts.url; },
        update: (id, opts) => { if (opts.active) activated = id; }
      },
      windows: { update: (id, opts) => { if (opts.focused) focused = id; } }
    };
    const fetch = async path => ({ok:true, json:async () => path.includes('popup/') ?
      { uuid: path.split('/').pop() } : { users:[{ activityContext:{ games:[{ numericId:liveGame }] } }] } });
    vm.runInNewContext(fs.readFileSync(require.resolve('../src/background/favorites.js'),'utf8'),
      { chrome, fetch, AbortSignal, console, URL, CLGRLiveGames: require('../src/live-games.js') });
    const check = (manual = false) => new Promise(resolve => {
      assert.equal(onMessage({type:'CHECK_FAVORITES', manual}, {url:chrome.runtime.getURL('src/watch/watch.html')}, resolve), true);
    });
    assert.ok((await check()).ok);
    assert.equal(notices.length, 0);
    data.watchAlerts = true;
    assert.ok((await check()).ok);
    assert.equal(notices.length, 0);
    granted = true;
    assert.ok((await check()).ok);
    assert.ok((await check()).ok);
    assert.deepEqual(notices, ['clgr-live-12345678']);
    await onClick('wrong-id');
    assert.equal(url, undefined);
    await onClick(notices[0]);
    assert.equal(url, 'https://www.chess.com/game/live/12345678');
    url = undefined;
    openTabs.push({ id: 1, windowId: 7, url:'https://www.chess.com/game/live/123456789' },
      { id: 2, windowId: 8, url:'https://www.chess.com/live/game/12345678/?tab=watch' });
    await onClick(notices[0]);
    assert.equal(activated, 2);
    assert.equal(focused, 8);
    assert.equal(url, undefined);
    liveGame++;
    for (const row of data.watchPresence) row.time -= 10000;
    await check();
    assert.equal(notices.length, 1);
    await Promise.all([check(true), check(true)]);
    assert.deepEqual(notices, ['clgr-live-12345678', 'clgr-live-12345679']);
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

  await test('On-board spectator menu preserves review depth when migrating legacy settings', () => {
    const legacy = { depth: 16, workers: 4 };
    const settings = content.withSpectatorDepth(legacy, 14);
    assert.deepEqual(settings, { depth: 8, workers: 4, depthUnit: 'moves', evalBarDepth: 14 });
    assert.equal(legacy.depth, 16);
    assert.equal(content.withSpectatorDepth(settings, 'infinite').depth, 8);
    assert.equal(content.withSpectatorDepth(undefined, 18).depth, 8);
  });

  await test('Popup palette edits preserve newer studio preferences and disabled actions', async () => {
    const controls = new Map();
    const make = () => ({
      set className(value) { this.classList.items = new Set(value.split(' ')); },
      options: [], classList: {
        items: new Set(), add(k) { this.items.add(k); }, remove(k) { this.items.delete(k); },
        contains(k) { return this.items.has(k); }, toggle(k, on) { on ? this.add(k) : this.remove(k); }
      },
      appendChild(o) { this.options.push(o); }, add(o) { this.options.push(o); },
      addEventListener(name, fn) { this[name] = fn; }
    });
    const get = id => {
      if (!controls.has(id)) controls.set(id, make());
      return controls.get(id);
    };
    const data = { reviewSettings: { depth: 9, depthUnit: 'moves', workers: 5, showBestMove: false } };
    let init, edit;
    vm.runInNewContext(fs.readFileSync(require.resolve('../src/popup/popup.js'), 'utf8'), {
      setTimeout, clearTimeout,
      navigator: { hardwareConcurrency: 8 },
      Option: class { constructor(text, value) { this.value = value; } },
      document: { getElementById: get, querySelectorAll: () => [], createElement: make, addEventListener(event, fn) { init = fn; } },
      window: { createNightEditor(el, toggle, initial, save) { edit = save; } },
      chrome: { runtime: {}, tabs: { query: async () => [] }, storage: {
        local: { get: async () => structuredClone(data), set: async patch => Object.assign(data, patch) }
      } }
    });
    await init();
    assert.equal(get('status-title').textContent, 'Ready to review');
    assert.equal(get('popup-depth').value, '9');
    data.reviewSettings.workers = 7;
    edit({ nightDarkMode: true, nightTheme: 'grove' });
    get('toggle-free-analysis').checked = false;
    await get('toggle-free-analysis').change();
    assert.equal(data.reviewSettings.workers, 7);
    assert.equal(data.reviewSettings.showBestMove, false);
    assert.equal(data.reviewSettings.nightTheme, 'grove');
    assert.equal(data.playerStatsSettings, undefined);
    assert.ok(get('studio-actions').classList.contains('hidden'));
    assert.equal(get('status-title').textContent, 'No finished game');
  });

  await test('Notebook only selects replayed positions from a confirmed finished game', () => {
    const { positions } = require('../src/popup/notebook.js');
    const payload = { isFinished: true, result: '1-0', pgn: '1. e4 e5 2. Nf3 Nc6 1-0' };
    const fen = parsePgn(payload.pgn).moves[1].fenAfter;
    assert.equal(positions({ ...payload, isFinished: false }, fen), null);
    assert.equal(positions({ ...payload, result: '0-1' }, fen), null);
    assert.equal(positions({ ...payload, pgn: '1. e4 *' }, fen), null);
    assert.equal(positions(payload, START_FEN).index, 0);
    const data = positions(payload, fen.split(' ').slice(0, 2).join(' '));
    assert.equal(data.index, 2);
    assert.equal(data.moveCount, 2);
    assert.equal(data.line[2].fen, fen);
    assert.equal(data.line[2].label, 'After 1... e5');
    assert.equal(positions(payload, 'unrelated').index, -1);
    const repeated = positions({ ...payload, pgn: '1. Nf3 Nf6 2. Ng1 Ng8 1-0' },
      START_FEN.split(' ').slice(0, 2).join(' '));
    assert.equal(repeated.index, -1);
  });

  await test('Notebook edits preserve other players and never evict a note at capacity', () => {
    const { upsert } = require('../src/popup/notebook.js');
    const item = { players: 'A vs B', fen: START_FEN };
    const first = upsert([], item, '  Review this  ');
    assert.equal(first[0].note, 'Review this');
    const second = upsert(first, { ...item, players: 'A vs C' }, 'other');
    assert.equal(second.length, 2);
    const full = Array.from({ length: 100 }, (_, i) => ({ ...item, players: String(i) }));
    assert.throws(() => upsert(full, item, 'new'), /full/);
    const edited = upsert(full, full[3], 'x'.repeat(300));
    assert.equal(edited.length, 100);
    assert.equal(edited[0].note.length, 280);
  });

  await test('PGN rejects stray closing braces and preserves move numbers from Black-to-move FEN', () => {
    const { exportAnnotatedPgn } = require('../src/review/js/analyzer.js');
    assert.throws(() => parsePgn('1. e4 } e5 *'), /brace/);
    const fen = START_FEN.replace(' w ', ' b ').replace(/ 1$/, ' 22');
    const game = parsePgn('[FEN "' + fen + '"]\n\n22... e5 23. e4 *');
    assert.deepEqual(game.moves.map(m => m.moveNumber), [22, 23]);
    const exported = exportAnnotatedPgn({ parsedGame: game, moves: game.moves });
    assert.ok(exported.includes('22... e5 23. e4'));
    assert.equal(parsePgn(exported).finalFen, game.finalFen);
  });

  await test('Empty and stale engine lines produce playable personal puzzles', () => {
    const { extractPersonalMistakePuzzles } = require('../src/review/js/analyzer.js');
    const game = parsePgn('1. e4 f6 1-0');
    const move = game.moves[1];
    move.classification = { key: 'mistake', deltaEp: 0.3 };
    for (const pvUci of [[], ['f7f6', 'd2d4', 'b8c6']]) {
      move.evalBefore = { bestMoveUci: 'e7e5', pvLines: [{ pvUci }] };
      const [puzzle] = extractPersonalMistakePuzzles({ parsedGame: game, moves: game.moves }, 'b');
      assert.deepEqual(puzzle.moves, ['e2e4', 'e7e5']);
    }
  });

  await test('Popup width is independent of the tiny startup viewport and scrolls only once', () => {
    const css = fs.readFileSync(require.resolve('../src/popup/popup.css'), 'utf8');
    const page = css.match(/(?:^|\n)html\s*\{([^}]*)\}/)?.[1];
    const frame = css.match(/\.popup-root\s*\{([^}]*)\}/)?.[1];
    assert.match(page, /min-width:\s*376px/);
    assert.doesNotMatch(css, /(?:width|inline-size)\s*:[^;{}]*\d(?:[sld]?vw|vi)\b/i);
    assert.doesNotMatch(frame, /overflow(?:-y)?:\s*(auto|scroll)/);
  });
};
