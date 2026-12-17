'use strict';
// Run after building. Synthetic Chess.com pages exercise both isolated and main-world scripts.
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const ext = path.resolve(__dirname, '../dist/chrome');
const { parsePgn } = require('../src/review/js/chess.js');
async function testSharedSettings(ctx, worker) {
  const review = await ctx.newPage();
  const puzzle = await ctx.newPage();
  for (const page of [review,puzzle]) page.setDefaultTimeout(7500);
  const read = () => worker.evaluate(async () => (await chrome.storage.local.get('reviewSettings')).reviewSettings);
  const update = patch => worker.evaluate(async patch => {
    const { reviewSettings } = await chrome.storage.local.get('reviewSettings');
    await chrome.storage.local.set({ reviewSettings: { ...reviewSettings, ...patch } });
  }, patch);
  await update({ depthUnit:'moves', depth:8, workers:1, playSounds:true, analysisEnabled:true, puzzlesEnabled:true });
  await review.goto(new URL('/src/review/review.html', worker.url()).href);
  await review.locator('#nav-export-btn').waitFor();
  await puzzle.goto(new URL('/src/puzzles/puzzles.html', worker.url()).href);
  await puzzle.locator('#btn-toggle-sound').waitFor();
  // Reproduce a long-lived Studio tab after changing the popup settings.
  await update({ depth:10, evalBarDepth:12, workers:3, analysisEnabled:false, puzzlesEnabled:false, spectatorEvalBar:false });
  await review.click('#nav-sound-btn');
  await review.waitForFunction(async () => (await chrome.storage.local.get('reviewSettings')).reviewSettings.playSounds === false);
  const afterMute = await read();
  assert.equal(afterMute.analysisEnabled, false, 'Muting Studio must preserve disabled analysis');
  assert.equal(afterMute.puzzlesEnabled, false);
  assert.equal(afterMute.spectatorEvalBar, false);
  assert.equal(afterMute.depth, 10);
  await puzzle.waitForFunction(() => document.getElementById('btn-toggle-sound').style.opacity === '0.4');
  await puzzle.click('#btn-toggle-sound');
  await review.waitForFunction(() => document.getElementById('nav-sound-btn').classList.contains('active'));
  await review.click('#nav-settings-btn');
  assert.equal(await review.inputValue('#setting-workers'), '3');
  assert.equal(await review.inputValue('#setting-depth'), '10');
  assert.equal(await review.inputValue('#setting-eval-depth'), '12');
  await review.selectOption('#setting-multipv', '2');
  await update({ depth:14, evalBarDepth:'infinite', nightTheme:'iris', nightDarkMode:true, spectatorExplainMove:false });
  await review.waitForFunction(() => document.getElementById('setting-eval-depth').value === 'infinite');
  assert.equal(await review.inputValue('#setting-depth'), '14');
  assert.equal(await review.inputValue('#setting-multipv'), '2');
  await review.click('#btn-save-settings');
  await review.locator('#settings-status').waitFor();
  const result = await read();
  assert.equal(result.multiPv, 2);
  assert.equal(result.depth, 14);
  assert.equal(result.evalBarDepth, 'infinite');
  assert.equal(result.nightTheme, 'iris');
  assert.equal(result.nightDarkMode, true);
  assert.equal(result.spectatorExplainMove, false);
  assert.equal(result.workers, 3);
  assert.equal(result.analysisEnabled, false);
  await review.close();
  await puzzle.close();
  console.log('PASS: shared settings, sound sync, thread count and open settings dialog');
}

async function testCancelAutoWatch(ctx, worker) {
  const page = await ctx.newPage();
  page.setDefaultTimeout(7500);
  const original = 'https://www.chess.com/game/live/1234567890';
  await page.route('**/callback/user/popup/*', r => r.fulfill({ json: { uuid: 'river-id' } }));
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  await page.route('**/service/presence/users?*', async route => {
    await delayed;
    await route.fulfill({ json: { users: [
      { uuid:'river-id', activityContext: { games: [{ numericId:1234567892 }] } }
    ] } });
  });
  await worker.evaluate(async () => {
    const { reviewSettings } = await chrome.storage.local.get('reviewSettings');
    await chrome.storage.local.set({reviewSettings:{...reviewSettings, autoWatchGames:true}});
  });
  await page.goto(original);
  const lookup = page.waitForRequest('**/service/presence/users?*');
  await page.evaluate(() => {
    document.querySelector('wc-chess-board').game.isGameOver = () => true;
    window.dispatchEvent(new CustomEvent('CLGR_REQUEST_MAIN_WORLD_STATE'));
  });
  await lookup;
  await page.click('.clgr-autowatch-host .close');
  const response = page.waitForResponse('**/service/presence/users?*');
  release();
  await (await response).finished();
  // Wait through another poll so an erroneous redirect has time to commit.
  await page.waitForTimeout(900);
  assert.equal(page.url(), original);
  assert.ok(await page.isHidden('.clgr-autowatch-host'));
  await page.close();
  console.log('PASS: dismissing Auto-Watch ignores a delayed match');
}

async function testWatch() {
  const ctx = await chromium.launchPersistentContext('', {
    executablePath: process.env.BROWSER_EXE, channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext]
  });
  try {
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 6000 });
    await worker.evaluate(async () => {
      for (let i = 0; i < 60; i++) {
        if ((await chrome.storage.local.get('reviewSettings')).reviewSettings) break;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      await chrome.storage.local.set({
        reviewSettings: { spectatorEvalBar: false, analysisEnabled: false, playerStatsEnabled: false },
        playerStatsSettings: { enabled: false }
      });
    });
    const games = [];
    const moves = parsePgn('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Nb8 10. d4 Nbd7 0-1').moves;
    await ctx.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.protocol === 'chrome-extension:') return route.continue();
      if (url.hostname !== 'www.chess.com' || !url.pathname.startsWith('/game/live/')) return route.abort();
      const id = Number(url.pathname.slice(-1));
      const players = [['River','Luna'],['Atlas','Mira'],['Sky','Cedar'],['Birch','Jade'],['OwnGame','Phoenix'],['Aster','Iris']];
      const [white,black] = players[id];
      return route.fulfill({ contentType: 'text/html', body:
        '<div id="board-layout-player-top"><span class="user-username-component">' + black + '</span></div>' +
        '<wc-chess-board style="display:block;width:500px;height:500px"></wc-chess-board>' +
        '<div id="board-layout-player-bottom"><span class="user-username-component">' + white + '</span></div>' +
        '<script>window.fen=' + JSON.stringify(moves[(id*4) % moves.length].fenAfter) + ';window.playing=' + (id === 4) + ';' +
        'document.querySelector("wc-chess-board").game={getFEN:()=>window.fen,' +
        'getOptions:()=>({isUserPlaying:window.playing,isReadOnly:!window.playing})};</script>' });
    });
    for (let i=0; i<5; i++) {
      const tab = await ctx.newPage();
      await tab.goto('https://www.chess.com/game/live/123456789' + i);
      games.push(tab);
    }
    const launch = async id => {
      const popup = await ctx.newPage();
      await popup.goto(new URL('/src/popup/popup.html', worker.url()).href);
      await popup.locator(id).waitFor({ timeout: 5000 });
      await popup.evaluate(id => document.querySelector(id).click(), id);
    };
    const opened = ctx.waitForEvent('page', {
      predicate: tab => tab.url().includes('/src/watch/watch.html'), timeout: 8000
    });
    await launch('#open-favorites');
    const page = await opened;
    page.setDefaultTimeout(9000);
    await page.setViewportSize({ width: 1320, height: 940 });
    page.on('pageerror', err => console.error(err.message));
    await page.bringToFront();
    await page.waitForFunction(() => document.activeElement.id === 'username');
    await page.waitForFunction(() => document.querySelectorAll('article').length === 4);
    assert.equal(await page.locator('#sources input').count(), 4);
    assert.ok(!(await page.innerText('body')).includes('OwnGame'));
    // Serve deterministic public status responses, never contact real accounts.
    await worker.evaluate(() => {
      self.fetch = async path => ({
        ok: true, json: async () => path.includes('popup/') ? { uuid: 'alice-id' } :
          { users: [{ uuid: 'alice-id', activityContext: { games: [{ numericId: 1234567895 }] } }] }
      });
    });
    await page.fill('#username', '@Alice');
    await page.click('#follow button');
    await page.locator('#favorites .live').waitFor();
    assert.equal(await page.isChecked('#alerts'), false);
    await page.locator('.flip').first().click();
    assert.equal(await page.locator('.top strong').first().textContent(), 'River');
    await games[0].evaluate(fen => { window.fen = fen; }, moves[1].fenAfter);
    await page.waitForFunction(() => document.querySelector('.turn').textContent === 'White to move');
    assert.equal(await page.locator('article').first().locator('.last').textContent(), 'e5');
    assert.equal(await page.locator('article').first().locator('.played').count(), 2);
    assert.ok(await page.locator('article').first().locator('img.played[alt="p e5"]').isVisible());
    await page.locator('.flip').first().click();
    assert.ok(await page.locator('article').first().locator('img.played[alt="p e5"]').isVisible());
    if (process.env.WATCH_PREVIEW) await page.screenshot({path: process.env.WATCH_PREVIEW});
    await page.fill('#username', 'ALICE');
    await page.click('#follow button');
    assert.equal(await page.locator('#favorites .row').count(), 1);
    await page.fill('#username', '');
    await page.evaluate(() => { chrome.permissions.request = async () => false; });
    await page.click('#alerts');
    await page.waitForFunction(() => document.getElementById('message').textContent.includes('Allow notifications'));
    assert.equal(await page.isChecked('#alerts'), false);
    assert.ok(!await worker.evaluate(async () => (await chrome.storage.local.get('watchAlerts')).watchAlerts));
    // A fifth verified game should leave the chosen four in place.
    // Capture the requested URL before opening the new tab. Playwright cannot
    // intercept every browser-initiated first navigation on Windows.
    await page.evaluate(() => {
      const create = chrome.tabs.create.bind(chrome.tabs);
      chrome.tabs.create = opts => {
        window.requestedTab = opts;
        return create({ ...opts, url: 'about:blank' });
      };
    });
    const newTab = ctx.waitForEvent('page', { timeout: 5000 });
    await page.click('#favorites .live');
    const extra = await newTab;
    const requested = await page.evaluate(() => window.requestedTab);
    assert.deepEqual(requested, { url: 'https://www.chess.com/game/live/1234567895', active: false });
    await extra.goto(requested.url);
    await page.bringToFront();
    await page.waitForFunction(() => document.querySelectorAll('#sources input').length === 5);
    assert.ok(await page.locator('#sources input').last().isDisabled());
    await page.locator('#sources input').nth(1).uncheck();
    await page.locator('#sources input').last().check();
    assert.equal(await page.locator('article').count(), 4);
    assert.ok((await page.innerText('#boards')).includes('Aster'));
    assert.equal(await page.locator('.turn').first().textContent(), 'White to move');
    await page.click('[aria-label="Remove alice"]');
    await page.waitForFunction(() => !document.querySelector('#favorites .row'));
    await games[0].evaluate(fen => { window.fen = fen; }, moves[9].fenAfter);
    await page.waitForFunction(() => document.querySelector('.last').textContent === '');
    assert.equal(await page.locator('article').first().locator('.played').count(), 0);
    await games[0].evaluate(() => { window.playing = true; });
    await page.waitForFunction(() => document.querySelectorAll('article').length === 3);
    assert.ok(!(await page.innerText('body')).includes('River'));
    // A lost bridge must not leave the previous board displayed as live.
    await games[2].evaluate(() => window.__CLGR_BRIDGE_INSTANCE__.destroy());
    await page.waitForFunction(() => document.querySelectorAll('article').length === 2);
    assert.ok(!(await page.innerText('body')).includes('Sky'));
    await page.fill('#username', 'Unsubmitted');
    await launch('#open-watch');
    await page.waitForFunction(() => !document.hidden && document.activeElement.id !== 'username');
    await launch('#open-favorites');
    await page.waitForFunction(() => !document.hidden && document.activeElement.id === 'username');
    assert.equal(await page.inputValue('#username'), 'Unsubmitted');
    assert.equal(ctx.pages().filter(tab => tab.url().includes('/src/watch/watch.html')).length, 1);
    const review = await ctx.newPage();
    review.setDefaultTimeout(7500);
    await review.goto(new URL('/src/review/review.html', worker.url()).href);
    await review.click('#nav-export-btn');
    const recap = review.locator('#btn-copy-raw-pgn + #btn-game-recap');
    await recap.waitFor();
    assert.equal(await review.innerText('#btn-copy-raw-pgn'), 'Copy PGN');
    assert.ok(await review.isHidden('#btn-copy-annotated-pgn'));
    if (process.env.WATCH_PREVIEW) {
      await review.locator('#modal-export .export-actions-grid').screenshot({
        path: process.env.WATCH_PREVIEW.replace('.png', '-export.png')
      });
    }
    const download = review.waitForEvent('download');
    await recap.click();
    assert.match((await download).suggestedFilename(), /^game-recap-.*\.png$/);
    await review.close();
    await testCancelAutoWatch(ctx, worker);
    await testSharedSettings(ctx, worker);
    console.log('PASS: watch shortcuts, Review Studio recap, four mirrors, move highlights, flip, refresh, favorites, fifth board, player lock, stale tab removal');
  } finally { await ctx.close(); }
}
testWatch().catch(err => { console.error(err); process.exitCode = 1; });
