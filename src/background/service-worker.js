/**
 * Background Service Worker for Chess.com Local Game Review (v2.4.1).
 * - Enforces fail-closed post-game and spectator anti-cheat gates.
 * - Persists spectator tab tracking across MV3 service-worker suspend cycles.
 * - Routes verified spectator FEN evaluations to the Offscreen Stockfish 19 Lite worker.
 * - Opens Local Game Review & Free Unlimited Puzzles strictly in a new tab inside the same window.
 */

const TERMINAL_RESULTS = new Set(['1-0', '0-1', '1/2-1\/2']);
const OFFSCREEN_DOC_PATH = 'src/offscreen/offscreen.html';
const OFFSCREEN_IDLE_MS = 45000;

let lastAutoOpenedSignature = null;
let lastAutoOpenedTime = 0;
let offscreenCreatingPromise = null;
let offscreenIdleTimer = null;
let activeSpectatorTabId = null;

/**
 * Extracts the [Result "..."] header or terminal movetext token from a PGN.
 * @param {string} pgn
 * @returns {string|null}
 */
function extractPgnResult(pgn) {
  if (typeof pgn !== 'string') return null;
  const headerMatch = pgn.match(/\[Result\s+"([^"]+)"\]/i);
  if (headerMatch) {
    const val = headerMatch[1].trim();
    if (val === '½-½') return '1/2-1/2';
    return val;
  }
  const trimmed = pgn.trim();
  const tailMatch = trimmed.match(/(1-0|0-1|1\/2-1\/2|½-½|\*)\s*$/);
  if (tailMatch) {
    return tailMatch[1] === '½-½' ? '1/2-1/2' : tailMatch[1];
  }
  return null;
}

/**
 * Validates that a review payload strictly belongs to a finished game.
 * @param {object} payload
 * @returns {{ ok: boolean, reason?: string }}
 */
function validateReviewPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, reason: 'Invalid payload.' };
  }
  if (payload.isFinished !== true) {
    return {
      ok: false,
      reason: 'Anti-cheat block: Analysis is only allowed after the game has finished.'
    };
  }
  if (typeof payload.pgn !== 'string' || !payload.pgn.trim()) {
    return {
      ok: false,
      reason: 'Missing PGN data for the finished game.'
    };
  }

  const pgnResult = extractPgnResult(payload.pgn);
  const declaredResult = payload.result === '½-½' ? '1/2-1/2' : payload.result;

  if (pgnResult === '*' || declaredResult === '*') {
    return {
      ok: false,
      reason: 'Anti-cheat block: Game result is still in progress (*).'
    };
  }

  const hasValidTerminalResult =
    TERMINAL_RESULTS.has(pgnResult) || TERMINAL_RESULTS.has(declaredResult);

  if (!hasValidTerminalResult) {
    return {
      ok: false,
      reason: 'Anti-cheat block: No terminal game result (1-0, 0-1, 1/2-1/2) found.'
    };
  }

  return { ok: true };
}

/**
 * Fail-closed spectator URL check: only allows verified Chess.com spectator/broadcast routes
 * while strictly blocking player-only, puzzles, computer, coach, lessons, and analysis routes.
 * @param {string|undefined} url
 * @param {{ isWatchTabActive?: boolean }} [options]
 * @returns {boolean} true if blocked
 */
function isBlockedSpectatorTabUrl(url, options = {}) {
  if (typeof url !== 'string' || !/^https:\/\/([^/]+\.)?chess\.com\//i.test(url)) {
    return true;
  }
  try {
    const parsed = new URL(url);
    const p = parsed.pathname.toLowerCase();
    if (/^\/(puzzles|drills|classroom|lessons|analysis|solo-chess)(\/|$)/i.test(p)) {
      return true;
    }
    if (/^\/play\/(computer|coach)(\/|$)/i.test(p)) {
      return true;
    }
    const isWatchOnlineRoute =
      options.isWatchTabActive === true && /^\/play\/online(\/|$)/i.test(p);
    const isAllowedRoute =
      /^\/(watch|tv|events|live|play\/online\/watch|tournament|tournaments|play\/arena)(\/|$)/i.test(p) ||
      /^\/(game\/(live|daily)|live\/game|daily\/game)(\/|$)/i.test(p) ||
      /^\/game\/\d+(\/|$)/i.test(p) ||
      isWatchOnlineRoute;
    return !isAllowedRoute;
  } catch {
    return true;
  }
}

/**
 * Computes orphaned `game_<id>` storage keys that are no longer referenced by
 * `recentGames` or `latestGame`, preventing unbounded chrome.storage.local growth.
 * @param {object} allStorage
 * @param {Array} recentGames
 * @param {object|null} latestGame
 * @returns {string[]}
 */
function computeOrphanedGameStorageKeys(allStorage, recentGames = [], latestGame = null) {
  if (!allStorage || typeof allStorage !== 'object') return [];
  const keepIds = new Set();
  for (const g of recentGames) {
    if (g && g.id) keepIds.add(String(g.id));
  }
  if (latestGame && latestGame.id) {
    keepIds.add(String(latestGame.id));
  }
  const orphans = [];
  for (const key of Object.keys(allStorage)) {
    if (key.startsWith('game_')) {
      const id = key.slice(5);
      if (!keepIds.has(id)) {
        orphans.push(key);
      }
    }
  }
  return orphans;
}

let saveGameWriteQueue = Promise.resolve();
let saveGameSeq = 0;

/**
 * Persists a validated finished game payload and theme into chrome.storage.local,
 * automatically pruning stale `game_<id>` entries beyond the 30-game recent buffer.
 * @param {object} payload
 * @returns {Promise<string>} gameId
 */
function saveFinishedGamePayload(payload) {
  const run = async () => {
    const gameId = `${Date.now()}_${++saveGameSeq}`;
    const allStored = await chrome.storage.local.get(null);

    const entry = {
      ...payload,
      id: gameId,
      savedAt: new Date().toISOString()
    };

    const prevRecent = Array.isArray(allStored.recentGames) ? allStored.recentGames : [];
    const deduped = prevRecent.filter(
      (g) =>
        !(
          (g.gameSignature && payload.gameSignature && g.gameSignature === payload.gameSignature) ||
          (g.sourceUrl && payload.sourceUrl && g.sourceUrl === payload.sourceUrl && g.pgn === payload.pgn)
        )
    );
    const recentGames = [entry, ...deduped].slice(0, 30);

    const updates = {
      latestGame: entry,
      [`game_${gameId}`]: entry,
      recentGames
    };

    if (payload.theme && typeof payload.theme === 'object') {
      updates.lastSyncedTheme = {
        ...(allStored.lastSyncedTheme || {}),
        ...payload.theme
      };
    }

    await chrome.storage.local.set(updates);

    const orphanKeys = computeOrphanedGameStorageKeys(allStored, recentGames, entry);
    if (orphanKeys.length > 0 && chrome.storage.local.remove) {
      await chrome.storage.local.remove(orphanKeys);
    }

    return gameId;
  };
  const task = saveGameWriteQueue.then(run, run);
  saveGameWriteQueue = task.catch(() => {});
  return task;
}

/**
 * Always resolves launch mode to 'tab' (New Browser Tab).
 * @returns {'tab'}
 */
function resolveOpenMode() {
  return 'tab';
}

/**
 * Auto-opening after game finish is OFF by default so it never interrupts the user.
 * Only activates if the user explicitly turns it on in Settings.
 * @param {object|undefined} reviewSettings
 * @returns {boolean}
 */
function shouldAutoOpenOnFinish(reviewSettings) {
  return Boolean(
    reviewSettings &&
    reviewSettings.autoOpenOnFinish === true &&
    reviewSettings.userExplicitAutoOpen === true
  );
}

/**
 * Opens an extension page strictly in a new browser tab inside the EXACT same window
 * right next to the user's active tab. Never opens a separate popup window.
 * @param {string} relativePathWithQuery
 * @param {chrome.tabs.Tab|null} sourceTab
 */
async function openExtensionPageTab(relativePathWithQuery, sourceTab = null) {
  const url = chrome.runtime.getURL(relativePathWithQuery);

  let anchorTab = sourceTab;
  if (!anchorTab || typeof anchorTab.windowId !== 'number') {
    try {
      const [activeInFocused] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (activeInFocused) anchorTab = activeInFocused;
    } catch {}
  }

  if (anchorTab && typeof anchorTab.windowId === 'number') {
    const createOpts = {
      url,
      active: true,
      windowId: anchorTab.windowId
    };
    if (typeof anchorTab.index === 'number') {
      createOpts.index = anchorTab.index + 1;
    }
    try {
      await chrome.tabs.create(createOpts);
      return;
    } catch {
      try {
        await chrome.tabs.create({ url, active: true, windowId: anchorTab.windowId });
        return;
      } catch {}
    }
  }

  await chrome.tabs.create({ url, active: true });
}

async function openReviewInterface(queryString = '', _openMode = 'tab', sourceTab = null) {
  await openExtensionPageTab(`src/review/review.html${queryString}`, sourceTab);
}

async function setTrackedSpectatorTabId(tabId) {
  activeSpectatorTabId = typeof tabId === 'number' ? tabId : null;
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.session) {
      if (activeSpectatorTabId !== null) {
        await chrome.storage.session.set({ activeSpectatorTabId });
      } else {
        await chrome.storage.session.remove('activeSpectatorTabId');
      }
    }
  } catch {}
}

async function getTrackedSpectatorTabId() {
  if (activeSpectatorTabId !== null) return activeSpectatorTabId;
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.session) {
      const s = await chrome.storage.session.get('activeSpectatorTabId');
      if (typeof s?.activeSpectatorTabId === 'number') {
        activeSpectatorTabId = s.activeSpectatorTabId;
      }
    }
  } catch {}
  return activeSpectatorTabId;
}

async function waitForOffscreenReady(maxAttempts = 25, pingFn = null) {
  const doPing =
    pingFn ||
    (async () => {
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        return chrome.runtime.sendMessage({ type: 'OFFSCREEN_PING' });
      }
      return null;
    });
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const pong = await doPing();
      if (pong && pong.ready) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

function bumpOffscreenIdleTimer(timeoutMs = OFFSCREEN_IDLE_MS) {
  clearTimeout(offscreenIdleTimer);
  offscreenIdleTimer = setTimeout(async () => {
    try {
      await chrome.offscreen.closeDocument();
    } catch {}
  }, timeoutMs);
}

/**
 * Ensures the MV3 Offscreen Stockfish 19 Lite document exists and resets its idle timer.
 */
async function ensureOffscreenDocument() {
  if (!chrome.offscreen) return false;

  bumpOffscreenIdleTimer(OFFSCREEN_IDLE_MS);

  try {
    if (typeof chrome.runtime.getContexts === 'function') {
      const contexts = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [chrome.runtime.getURL(OFFSCREEN_DOC_PATH)]
      });
      if (contexts && contexts.length > 0) {
        const alive = await waitForOffscreenReady(5);
        if (alive) return true;
        try {
          await chrome.offscreen.closeDocument();
        } catch {}
      }
    }
  } catch {}

  if (offscreenCreatingPromise) {
    await offscreenCreatingPromise;
    return waitForOffscreenReady(15);
  }

  offscreenCreatingPromise = chrome.offscreen
    .createDocument({
      url: OFFSCREEN_DOC_PATH,
      reasons: ['WORKERS'],
      justification: 'Run local Stockfish 19 Lite WASM worker for spectator evaluation bar'
    })
    .catch(() => {})
    .finally(() => {
      offscreenCreatingPromise = null;
    });

  await offscreenCreatingPromise;
  return waitForOffscreenReady(25);
}

function getLocalSpectatorEngine() {
  return globalThis.__CLGR_LOCAL_SPECTATOR_ENGINE__ || null;
}

function forwardSpectatorEvalToTab(message) {
  if (!message || typeof message !== 'object') return;
  if (typeof chrome !== 'undefined' && chrome.offscreen) {
    bumpOffscreenIdleTimer();
  }
  if (typeof message.tabId === 'number' && typeof chrome !== 'undefined' && chrome.tabs?.sendMessage) {
    chrome.tabs.sendMessage(message.tabId, {
      type: 'SPECTATOR_EVAL_UPDATE',
      fen: message.fen,
      requestId: message.requestId,
      cp: message.cp,
      mate: message.mate,
      wdl: message.wdl,
      depth: message.depth,
      plyDepth: message.plyDepth,
      targetDepth: message.targetDepth,
      bestMoveUci: message.bestMoveUci || null,
      bestMoveSan: message.bestMoveSan,
      pvUci: Array.isArray(message.pvUci) ? message.pvUci.slice(0, 10) : null,
      done: message.done
    }).catch(() => {});
  }
}

async function stopOffscreenEval() {
  if (typeof chrome === 'undefined' || !chrome.offscreen) {
    try {
      getLocalSpectatorEngine()?.stopEval();
    } catch {}
    return;
  }
  try {
    chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP_EVAL' }).catch(() => {});
  } catch {}
}

/**
 * Injects content scripts into an already-open Chess.com tab so the user does not
 * need to reload the tab after installing or reloading the extension.
 * @param {number} tabId
 */
async function ensureChessComTabScripts(tabId) {
  if (!chrome.scripting) return;
  try {
    await chrome.scripting.insertCSS({
      target: { tabId },
      files: ['src/content/content.css', 'src/content/player-stats.css']
    });
  } catch {}
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['src/content/page-bridge.js'],
      world: 'MAIN'
    });
  } catch {}
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['src/review/js/chess.js', 'src/content/content.js', 'src/content/player-stats.js'],
      world: 'ISOLATED'
    });
  } catch {}
}

/**
 * Injects content scripts into all currently open Chess.com tabs.
 */
async function injectIntoOpenChessComTabs() {
  if (!chrome.tabs) return;
  try {
    const tabs = await chrome.tabs.query({ url: 'https://*.chess.com/*' });
    for (const tab of tabs) {
      if (tab.id) {
        await ensureChessComTabScripts(tab.id);
      }
    }
  } catch {}
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onInstalled.addListener(async () => {
    try {
      const stored = await chrome.storage.local.get(['reviewSettings']);
      const prev = stored.reviewSettings || {};
      const validEvalMoves = new Set([8, 12, 14, 18]);
      const parsedEb = parseInt(prev.evalBarDepth, 10);
      const isInfEb =
        prev.evalBarDepth === 'infinite' || prev.evalBarDepth === 'unlimited' || prev.evalBarDepth === 0;
      const nextSettings = {
        ...prev,
        openMode: 'tab',
        depthUnit: 'moves',
        depth:
          prev.depthUnit === 'moves'
            ? Math.max(4, Math.min(20, parseInt(prev.depth, 10) || 8))
            : Math.max(6, Math.min(18, Math.round((parseInt(prev.depth, 10) || 16) / 2))),
        evalBarDepth: isInfEb
          ? 'infinite'
          : (prev.depthUnit === 'moves' && validEvalMoves.has(parsedEb) ? parsedEb : 18),
        spectatorEvalBar: prev.spectatorEvalBar !== false,
        playerStatsEnabled: prev.playerStatsEnabled !== false,
        puzzlesEnabled: prev.puzzlesEnabled !== false,
        analysisEnabled: prev.analysisEnabled !== false,
        spectatorExplainMove: prev.spectatorExplainMove !== false
      };
      if (nextSettings.userExplicitAutoOpen !== true) {
        nextSettings.autoOpenOnFinish = false;
      }
      await chrome.storage.local.set({ reviewSettings: nextSettings });
    } catch {}
    injectIntoOpenChessComTabs();
  });

  if (chrome.tabs && chrome.tabs.onRemoved) {
    chrome.tabs.onRemoved.addListener(async (tabId) => {
      const tracked = await getTrackedSpectatorTabId();
      if (tabId === tracked) {
        await setTrackedSpectatorTabId(null);
        stopOffscreenEval();
      }
    });
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== 'object') return false;

    if (message.type === 'EVALUATE_SPECTATOR_FEN') {
      (async () => {
        try {
          if (chrome.runtime?.id && sender?.id && sender.id !== chrome.runtime.id) {
            sendResponse({ ok: false, blocked: true });
            return;
          }
          const tabId = sender?.tab?.id;
          const tabUrl = sender?.tab?.url || '';
          if (
            typeof tabId !== 'number' ||
            message.isVerifiedSpectator !== true ||
            typeof message.fen !== 'string' ||
            !message.fen.trim() ||
            isBlockedSpectatorTabUrl(tabUrl, { isWatchTabActive: message.isWatchTabActive === true })
          ) {
            sendResponse({ ok: false, blocked: true });
            return;
          }

          const stored = await chrome.storage.local.get(['reviewSettings']);
          const s = stored.reviewSettings || {};
          if (s.spectatorEvalBar === false) {
            sendResponse({ ok: false, disabled: true });
            return;
          }

          const requestedDepth = message.depth ?? s.evalBarDepth ?? 18;
          if (chrome.offscreen) {
            const okDoc = await ensureOffscreenDocument();
            if (!okDoc) {
              sendResponse({ ok: false, error: 'Offscreen API unavailable.' });
              return;
            }
            await setTrackedSpectatorTabId(tabId);
            try {
              await chrome.runtime.sendMessage({
                type: 'OFFSCREEN_EVAL_FEN',
                tabId,
                fen: message.fen,
                requestId: message.requestId || 0,
                depth: requestedDepth
              });
              sendResponse({ ok: true });
            } catch (sendErr) {
              sendResponse({ ok: false, error: sendErr?.message || 'Offscreen delivery failed.' });
            }
            return;
          }

          const localEng = getLocalSpectatorEngine();
          if (!localEng) {
            sendResponse({ ok: false, error: 'Offscreen API unavailable.' });
            return;
          }
          localEng.setEmitCallback(forwardSpectatorEvalToTab);
          await setTrackedSpectatorTabId(tabId);
          localEng.evalFen({
            tabId,
            fen: message.fen,
            requestId: message.requestId || 0,
            depth: requestedDepth
          });
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ ok: false, error: err?.message || String(err) });
        }
      })();
      return true;
    }

    if (message.type === 'STOP_SPECTATOR_EVAL') {
      (async () => {
        const senderTabId = sender?.tab?.id;
        const trackedTabId = await getTrackedSpectatorTabId();
        if (typeof senderTabId !== 'number' || trackedTabId === null || senderTabId === trackedTabId) {
          await setTrackedSpectatorTabId(null);
          stopOffscreenEval();
        }
        sendResponse({ ok: true });
      })();
      return true;
    }

    if (message.type === 'OFFSCREEN_EVAL_RESULT') {
      forwardSpectatorEvalToTab(message);
      return false;
    }

    if (message.type === 'OPEN_FREE_PUZZLES') {
      (async () => {
        try {
          const stored = await chrome.storage.local.get(['reviewSettings']);
          if (stored.reviewSettings?.puzzlesEnabled === false) {
            sendResponse({ ok: false, disabled: true });
            return;
          }
          await openExtensionPageTab('src/puzzles/puzzles.html', sender?.tab || null);
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ ok: false, error: err?.message || String(err) });
        }
      })();
      return true;
    }

    if (message.type === 'SYNC_CHESSCOM_THEME') {
      (async () => {
        try {
          if (message.theme && typeof message.theme === 'object') {
            const stored = await chrome.storage.local.get(['lastSyncedTheme']);
            await chrome.storage.local.set({
              lastSyncedTheme: {
                ...(stored.lastSyncedTheme || {}),
                ...message.theme
              }
            });
          }
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ ok: false, error: err?.message || String(err) });
        }
      })();
      return true;
    }

    if (message.type === 'ENSURE_TAB_SCRIPTS') {
      (async () => {
        try {
          if (typeof message.tabId === 'number') {
            await ensureChessComTabScripts(message.tabId);
          }
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ ok: false, error: err?.message || String(err) });
        }
      })();
      return true;
    }

    if (message.type === 'SAVE_FINISHED_GAME') {
      (async () => {
        try {
          const payload = message.payload;
          const validation = validateReviewPayload(payload);
          if (!validation.ok) {
            sendResponse({ ok: false, error: validation.reason });
            return;
          }
          const gameId = await saveFinishedGamePayload(payload);
          sendResponse({ ok: true, gameId });
        } catch (err) {
          sendResponse({ ok: false, error: err?.message || String(err) });
        }
      })();
      return true;
    }

    if (message.type === 'OPEN_LOCAL_REVIEW') {
      (async () => {
        try {
          const payload = message.payload;
          const validation = validateReviewPayload(payload);
          if (!validation.ok) {
            sendResponse({ ok: false, error: validation.reason });
            return;
          }

          const stored = await chrome.storage.local.get(['reviewSettings']);
          if (stored.reviewSettings?.analysisEnabled === false) {
            sendResponse({ ok: false, disabled: true });
            return;
          }
          if (message.autoTriggered) {
            if (!shouldAutoOpenOnFinish(stored.reviewSettings)) {
              sendResponse({ ok: false, skipped: true });
              return;
            }
            const sig = payload.gameSignature || payload.pgn;
            const now = Date.now();
            if (sig && sig === lastAutoOpenedSignature && now - lastAutoOpenedTime < 15000) {
              sendResponse({ ok: true, deduplicated: true });
              return;
            }
            lastAutoOpenedSignature = sig;
            lastAutoOpenedTime = now;
          }

          const gameId = await saveFinishedGamePayload(payload);
          const openMode = resolveOpenMode(stored.reviewSettings);
          await openReviewInterface(`?gameId=${encodeURIComponent(gameId)}`, openMode, sender?.tab || null);
          sendResponse({ ok: true, gameId });
        } catch (err) {
          sendResponse({ ok: false, error: err?.message || String(err) });
        }
      })();
      return true;
    }

    if (message.type === 'OPEN_REVIEW_STUDIO') {
      (async () => {
        try {
          const stored = await chrome.storage.local.get(['reviewSettings']);
          if (stored.reviewSettings?.analysisEnabled === false) {
            sendResponse({ ok: false, disabled: true });
            return;
          }
          const openMode = resolveOpenMode(stored.reviewSettings);
          await openReviewInterface('', openMode, sender?.tab || null);
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ ok: false, error: err?.message || String(err) });
        }
      })();
      return true;
    }

    return false;
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    TERMINAL_RESULTS,
    OFFSCREEN_IDLE_MS,
    extractPgnResult,
    validateReviewPayload,
    isBlockedSpectatorTabUrl,
    computeOrphanedGameStorageKeys,
    resolveOpenMode,
    shouldAutoOpenOnFinish,
    waitForOffscreenReady
  };
}
