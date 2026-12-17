'use strict';
// Optional real browser integration test. Build first with scripts/build-packages.js.
// Set BROWSER_EXE to a Chromium or Brave executable. Install Playwright separately
// or set PLAYWRIGHT_PATH to its module directory. Uses a fresh, temporary profile.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const extension = path.resolve(__dirname, '../dist/chrome');

async function testToolbar() {
  const ctx = await chromium.launchPersistentContext('', {
    channel: 'chromium', executablePath: process.env.BROWSER_EXE || undefined,
    headless: true, viewport: null,
    // Keep platform scrollbars enabled so their width counts in layout tests.
    ignoreDefaultArgs: ['--hide-scrollbars'],
    args: [
      '--disable-extensions-except=' + extension, '--load-extension=' + extension,
      '--window-size=' + (process.env.BROWSER_SIZE || '900,720'),
      '--force-device-scale-factor=' + (process.env.DISPLAY_SCALE || '1')
    ]
  });
  try {
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 10000 });
    // The tab supplies an extension context for chrome.extension.getViews().
    // Measure the actual browser action, never a tab forced to the target width.
    const tab = ctx.pages()[0] || await ctx.newPage();
    await tab.goto(new URL('/src/popup/popup.html', worker.url()).href);
    await worker.evaluate(() => chrome.action.openPopup());
    await tab.waitForFunction(() => {
      const w = chrome.extension.getViews({ type: 'popup' })[0];
      return w?.document.querySelector('.night-choices button') &&
        w.document.querySelector('#status-title').textContent !== 'Checking tab...';
    }, null, { timeout: 5000 });

    const inspect = async (selector, expected) => {
      const metrics = await tab.evaluate(async ({ selector, expected }) => {
        const w = chrome.extension.getViews({ type: 'popup' })[0];
        const d = w.document;
        if (selector) d.querySelector(selector).click();
        const frame = () => new Promise(resolve => w.requestAnimationFrame(resolve));
        for (let i = 0; i < 10; i++) await frame();
        const root = d.querySelector('.popup-root');
        // At high DPI the menu can be shorter than a settings section.
        // Confirm below-fold controls are reachable through document scrolling.
        const target = d.querySelector(expected);
        if (!expected.includes('notebook')) {
          target.scrollIntoView({ block: 'center' });
          await frame();
        }
        const rect = target.getBoundingClientRect();
        const menu = root.getBoundingClientRect();
        const frameStyle = w.getComputedStyle(root, '::after');
        const insets = ['left', 'top', 'right', 'bottom'].map(side => parseFloat(frameStyle[side]));
        return {
          width: w.innerWidth, height: w.innerHeight, bodyWidth: d.body.offsetWidth,
          pageWidth: d.documentElement.scrollWidth,
          offCenter: Math.abs(menu.left + menu.right - w.innerWidth),
          handleVisible: d.getElementById('scroll-handle').getBoundingClientRect().height > 0,
          overflowing: d.documentElement.scrollHeight > d.documentElement.clientHeight + 1,
          aligned: frameStyle.position === 'fixed' && frameStyle.pointerEvents === 'none' &&
            insets.every(value => value === 0) && frameStyle.borderTopLeftRadius === '0px' &&
            frameStyle.boxShadow.includes('inset'),
          rootOverflow: root.scrollWidth - root.clientWidth,
          nestedScroll: root.scrollHeight - root.clientHeight,
          visible: rect.width > 0 && rect.left >= 0 && rect.right <= w.innerWidth + 1 &&
            rect.top >= -1 && rect.bottom <= w.innerHeight + 1
        };
      }, { selector, expected });
      console.log(selector || 'open', metrics);
      assert.equal(metrics.bodyWidth, 376);
      assert.ok(Math.abs(metrics.width - 376) <= 1, 'Scrollbar changed the width of the popup');
      assert.equal(metrics.handleVisible, metrics.overflowing, 'Scroll handle visibility');
      assert.ok(metrics.pageWidth <= metrics.width + 1, 'Page scrolls sideways');
      assert.ok(metrics.rootOverflow <= 1 && metrics.nestedScroll <= 1, 'Nested scroll area');
      assert.ok(metrics.offCenter <= 1, 'Toolbar content shifted when the browser reserved scrollbar space');
      assert.ok(metrics.aligned, 'Glow must frame the visible popup on all sides while scrolling');
      assert.ok(metrics.visible, expected + ' is clipped or missing');
    };
    await inspect(null, '#open-notebook');
    await inspect('#open-notebook', '#close-notebook');
    await inspect('#close-notebook', '#open-notebook');
    await inspect('#toggle-night-mode', '#edit-night');
    assert.equal(await tab.evaluate(() => chrome.extension.getViews({ type: 'popup' })[0].document.getElementById('night-editor').hidden), true);
    await inspect('#edit-night', '.night-reset');
    await inspect('#edit-night', '#toggle-night-mode');
    await inspect('.group summary', '#toggle-spectator-eval');
    await inspect('.group:last-of-type summary', '#popup-workers');
    await testFinishedPopup(ctx, worker);
    console.log('PASS: toolbar sizing, finished-game actions, notebook and live lock');
  } finally {
    await ctx.close();
  }
}

// Exercise the packaged UI against synthetic game responses in an isolated tab.
// The toolbar itself is measured separately above.
async function testFinishedPopup(ctx, worker) {
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  const pgn = '1. e4 e5 2. Nf3 Nc6 1-0';
  const fen = require('../src/review/js/chess.js').parsePgn(pgn).moves[1].fenAfter;
  const url = new URL('/src/popup/popup.html', worker.url()).href;
  await worker.evaluate(() => chrome.storage.local.set({
    reviewSettings: { analysisEnabled: false, puzzlesEnabled: false }
  }));
  await page.addInitScript(({ pgn, fen }) => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      async writeText(text) {
        if (window.denyCopy) throw new Error('Clipboard unavailable');
        window.copied = text;
      }
    } });
    chrome.tabs.query = async () => [{ id: 1, url: 'https://www.chess.com/game/live/1' }];
    chrome.tabs.sendMessage = async () => ({
      ok: true, isLiveGame: window.live === true,
      boardFen: location.search ? null : fen,
      payload: {
        isFinished: true, result: '1-0', pgn,
        players: { white: { username: 'LongPlayerName'.repeat(4) }, black: { username: 'Black' } }
      }
    });
  }, { pgn, fen });
  await page.goto(url);
  await page.locator('#copy-pgn').waitFor();
  assert.equal(await page.locator('#game-board span').count(), 64);
  assert.equal(await page.isVisible('#btn-open-tab'), false);
  assert.equal(await page.isVisible('#btn-open-puzzles'), false);
  assert.equal(await page.evaluate(() => {
    const card = document.querySelector('#status-card');
    return card.scrollWidth <= card.clientWidth;
  }), true);
  assert.ok(await page.isVisible('#copy-pgn + #save-recap'));
  assert.ok(await page.isVisible('#open-favorites'));
  assert.ok(await page.isVisible('#open-watch'));
  const downloaded = page.waitForEvent('download');
  await page.click('#save-recap');
  const png = require('node:fs').readFileSync(await (await downloaded).path());
  assert.equal(png.toString('ascii', 1, 4), 'PNG');
  assert.equal(png.readUInt32BE(16), 1440);
  assert.equal(png.readUInt32BE(20), 864);

  await page.click('#edit-night');
  assert.ok(await page.isVisible('.night-colors'));
  const light = page.getByLabel('Light hex');
  await light.fill('#6fb0dc');
  await light.press('Enter');
  await page.selectOption('.piece-shadow', 'bold');
  await page.uncheck('.use-gradient');
  await page.uncheck('.use-coords');
  await page.waitForFunction(async () => {
    const { reviewSettings: s } = await chrome.storage.local.get('reviewSettings');
    return s.nightCustom && s.nightLight === '#6fb0dc' && s.nightShadow === 'bold' &&
      s.nightGradient === false && s.nightCoordinates === false;
  });
  await page.reload();
  await page.click('#edit-night');
  assert.ok(await page.isVisible('.night-colors'));
  assert.equal(await light.inputValue(), '#6fb0dc');
  assert.ok(await page.isChecked('.use-colors'));
  await page.click('#edit-night');
  // Simulate an on-board depth change while the popup is still visible.
  await worker.evaluate(async () => {
    const { reviewSettings } = await chrome.storage.local.get('reviewSettings');
    await chrome.storage.local.set({ reviewSettings: {
      ...reviewSettings, depthUnit: 'moves', evalBarDepth: 12,
      spectatorShowBestMove: false, spectatorExplainMove: false
    } });
  });
  await page.waitForFunction(() => document.getElementById('spectating-summary').textContent === 'Depth 12');
  assert.equal(await page.inputValue('#popup-eval-depth'), '12');
  assert.equal(await page.isChecked('#toggle-eval-best-move'), false);
  assert.equal(await page.isChecked('#toggle-explain-best'), false);
  await page.setViewportSize({ width: 376, height: 245 });
  const handle = page.locator('#scroll-handle');
  await handle.waitFor();
  const box = await handle.boundingBox();
  assert.ok(box.x >= 359 && box.x + box.width < 376 && box.y >= 13);
  await page.mouse.move(box.x + box.width / 2, box.y + 4);
  await page.mouse.down();
  await page.mouse.move(box.x - 24, 230, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1);
  await page.keyboard.press('Home');
  await page.waitForFunction(() => window.scrollY === 0);
  await page.setViewportSize({ width: 376, height: 600 });
  await handle.waitFor({ state: 'hidden' });
  await page.click('#copy-pgn');
  assert.equal(await page.evaluate(() => window.copied), pgn);
  await page.evaluate(() => { window.denyCopy = true; });
  await page.click('#copy-pgn');
  assert.equal(await page.inputValue('#manual-pgn'), pgn);
  await page.click('#bookmark-position');
  assert.equal(await page.inputValue('#position-picker'), '2');
  await page.fill('#position-note', 'Draft');
  await page.click('#next-position');
  await page.click('#next-position');
  assert.ok(await page.isDisabled('#next-position'));
  await page.click('#prev-position');
  await page.click('#prev-position');
  assert.equal(await page.inputValue('#position-note'), 'Draft');
  await page.click('#copy-position');
  assert.equal(await page.inputValue('#manual-fen'), fen);
  await page.click('#save-position');
  await page.locator('.note-row').waitFor();
  assert.equal(await worker.evaluate(async () =>
    (await chrome.storage.local.get('positionNotebook')).positionNotebook[0].fen), fen);
  const otherFen = require('../src/review/js/chess.js').parsePgn('1. d4 d5 1-0').moves[1].fenAfter;
  await worker.evaluate(async fen => {
    const { positionNotebook } = await chrome.storage.local.get('positionNotebook');
    await chrome.storage.local.set({ positionNotebook: [
      { players: 'Other game', label: 'After 1... d5', fen, note: 'Queen pawn' },
      ...positionNotebook
    ] });
  }, otherFen);
  await page.goto(url + '?noCursor');
  await page.click('#bookmark-position');
  assert.equal(await page.inputValue('#position-picker'), '');
  assert.ok(await page.isDisabled('#copy-position'));
  assert.ok(await page.isHidden('#save-position'));
  await page.locator('.note-edit').first().click();
  assert.ok(await page.isDisabled('#prev-position'));
  assert.ok(await page.isDisabled('#next-position'));
  await page.click('#copy-position');
  assert.equal(await page.evaluate(() => window.copied), otherFen);
  await page.evaluate(() => { window.denyCopy = true; });
  await page.click('#copy-position');
  assert.equal(await page.inputValue('#manual-fen'), otherFen);
  assert.equal(await page.textContent('#copy-position'), 'Copy FEN');
  await page.click('#close-notebook');
  await page.evaluate(() => { window.live = true; });
  await page.click('.group:last-of-type summary');
  await page.click('label[for="toggle-free-analysis"]');
  await page.waitForFunction(() => document.getElementById('status-title').textContent === 'Live Game Locked');
  for (const id of ['save-recap', 'copy-pgn', 'game-board', 'scoreboard', 'bookmark-position', 'btn-open-tab', 'manual-pgn']) {
    assert.ok(await page.isHidden('#' + id), id);
  }
}

testToolbar().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
