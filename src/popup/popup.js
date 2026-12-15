/**
 * Top-Right Browser Extension Popup for Chess.com Local Game Review (v2.4.1).
 * - Opens games or Free Puzzles strictly in a NEW TAB inside the active browser window.
 * - Enforces anti-cheat lock when a live Chess.com game is still in progress.
 */
(function () {
  let detectedPayload = null;
  let currentWindowTab = null;

  const statusCard = document.getElementById('status-card');
  const statusTitle = document.getElementById('status-title');
  const statusSubtitle = document.getElementById('status-subtitle');
  const primaryActions = document.getElementById('primary-actions');
  const studioActions = document.getElementById('studio-actions');
  const errorEl = document.getElementById('popup-error');
  const depthSelect = document.getElementById('popup-depth');
  const evalDepthSelect = document.getElementById('popup-eval-depth');
  const workersSelect = document.getElementById('popup-workers');
  const toggleSpectatorEval = document.getElementById('toggle-spectator-eval');
  const toggleEvalBestMove = document.getElementById('toggle-eval-best-move');
  const toggleAutoWatch = document.getElementById('toggle-auto-watch');
  const toggleNightMode = document.getElementById('toggle-night-mode');
  const togglePlayerStats = document.getElementById('toggle-player-stats');
  const toggleFreePuzzles = document.getElementById('toggle-free-puzzles');
  const toggleFreeAnalysis = document.getElementById('toggle-free-analysis');
  const toggleExplainBest = document.getElementById('toggle-explain-best');
  const statsIntervalSelect = document.getElementById('popup-stats-interval');
  const btnOpenPuzzles = document.getElementById('btn-open-puzzles');
  const permissionCard = document.getElementById('permission-card');
  const btnGrantPermissions = document.getElementById('btn-grant-permissions');

  const REQUIRED_HOST_ORIGINS = [
    'https://*.chess.com/*',
    'https://*.chesscomfiles.com/*',
    'https://lichess.org/*',
    'https://explorer.lichess.ovh/*',
    'https://tablebase.lichess.ovh/*'
  ];

  async function checkHostPermissions() {
    if (!permissionCard || !chrome.permissions?.contains) return true;
    try {
      const hasChess = await chrome.permissions.contains({ origins: ['https://*.chess.com/*'] });
      permissionCard.classList.toggle('hidden', Boolean(hasChess));
      return Boolean(hasChess);
    } catch {
      return true;
    }
  }

  function showError(msg) {
    errorEl.textContent = msg;
    errorEl.classList.remove('hidden');
  }

  function populateThreadOptions(selectedVal) {
    const hw = Math.max(1, Math.min(32, Math.floor(navigator.hardwareConcurrency || 4)));
    const rec = hw <= 2 ? hw : Math.max(2, Math.min(24, hw - 1));
    const presets = new Set([1, 2, 3, 4, 6, 8, 12, 16, 24, 32, rec, hw]);
    const valid = Array.from(presets)
      .filter((n) => n >= 1 && n <= Math.max(16, hw))
      .sort((a, b) => a - b);

    workersSelect.innerHTML = '';
    const autoOpt = document.createElement('option');
    autoOpt.value = 'auto';
    autoOpt.textContent = `Auto (${rec} / ${hw} threads)`;
    workersSelect.appendChild(autoOpt);

    for (const n of valid) {
      const opt = document.createElement('option');
      opt.value = String(n);
      opt.textContent = `${n} Thread${n > 1 ? 's' : ''}${n === hw && hw > 2 ? ' (100% CPU)' : ''}`;
      workersSelect.appendChild(opt);
    }

    const val = selectedVal === 'auto' || !selectedVal ? 'auto' : String(selectedVal);
    workersSelect.value = Array.from(workersSelect.options).some((o) => o.value === val) ? val : 'auto';
  }

  /**
   * Opens any extension page in a NEW TAB strictly inside the current browser window
   * right next to the user's active tab.
   */
  async function openExtensionPageInNewTab(relativePathWithQuery) {
    const url = chrome.runtime.getURL(relativePathWithQuery);
    let tab = currentWindowTab;
    if (!tab) {
      try {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        tab = tabs[0] || null;
      } catch {}
    }

    const createOpts = { url, active: true };
    if (tab && typeof tab.windowId === 'number') {
      createOpts.windowId = tab.windowId;
    }
    if (tab && typeof tab.index === 'number') {
      createOpts.index = tab.index + 1;
    }

    try {
      await chrome.tabs.create(createOpts);
    } catch {
      await chrome.tabs.create({ url, active: true });
    }
    window.close();
  }

  async function saveGameAndOpenInNewTab(payload) {
    const res = await chrome.runtime.sendMessage({
      type: 'SAVE_FINISHED_GAME',
      payload
    });
    if (!res || !res.ok) {
      showError(res?.error || 'Could not save finished game.');
      return;
    }
    await openExtensionPageInNewTab(`src/review/review.html?gameId=${encodeURIComponent(res.gameId)}`);
  }

  function syncPuzzlesButtonVisibility() {
    btnOpenPuzzles.classList.toggle('hidden', !toggleFreePuzzles.checked);
  }

  async function loadQuickSettings() {
    const stored = await chrome.storage.local.get(['reviewSettings', 'playerStatsSettings']);
    const rawS = stored.reviewSettings || {};
    const ps = stored.playerStatsSettings || {};
    const validEvalMoves = new Set([8, 12, 14, 18]);
    const migratedDepth = rawS.depthUnit === 'moves'
      ? Math.max(4, Math.min(20, parseInt(rawS.depth, 10) || 8))
      : Math.max(6, Math.min(18, Math.round((parseInt(rawS.depth, 10) || 16) / 2)));
    const isInfEb = rawS.evalBarDepth === 'infinite' || rawS.evalBarDepth === 'unlimited' || rawS.evalBarDepth === 0;
    const parsedEb = parseInt(rawS.evalBarDepth, 10);
    const migratedEb = isInfEb
      ? 'infinite'
      : (rawS.depthUnit === 'moves' && validEvalMoves.has(parsedEb) ? parsedEb : 18);
    const s = { ...rawS, depth: migratedDepth, evalBarDepth: migratedEb, depthUnit: 'moves' };

    let depthTouched = false;
    const hasDepthOpt = Array.from(depthSelect.options).some((o) => o.value === String(s.depth));
    depthSelect.value = hasDepthOpt ? String(s.depth) : '8';
    const ebDepth = s.evalBarDepth === 'infinite' ? 'infinite' : String(s.evalBarDepth || 18);
    if (evalDepthSelect) {
      evalDepthSelect.value = Array.from(evalDepthSelect.options).some((o) => o.value === ebDepth) ? ebDepth : '18';
    }
    populateThreadOptions(s.workers || 'auto');

    // Feature toggles default to ON unless explicitly set false
    toggleSpectatorEval.checked = s.spectatorEvalBar !== false;
    if (toggleEvalBestMove) {
      toggleEvalBestMove.checked = s.spectatorShowBestMove !== false;
    }
    if (toggleAutoWatch) {
      toggleAutoWatch.checked = s.autoWatchGames === true;
    }
    const nightEditor = window.createNightEditor(document.getElementById('night-editor'), toggleNightMode, s, (settings) => {
      window.CLGRNight.apply(document.documentElement, settings);
      persistQuick(settings).catch(() => showError('Could not save your board settings.'));
    });
    window.CLGRNight.apply(document.documentElement, s);
    const playerStatsOn = ps.enabled !== false && s.playerStatsEnabled !== false;
    if (togglePlayerStats) {
      togglePlayerStats.checked = playerStatsOn;
    }
    if (statsIntervalSelect) {
      const iv = typeof ps.timeInterval === 'string' ? ps.timeInterval : 'last 12 hours';
      statsIntervalSelect.value = Array.from(statsIntervalSelect.options).some((o) => o.value === iv)
        ? iv
        : 'last 12 hours';
      statsIntervalSelect.disabled = !playerStatsOn;
    }
    toggleFreePuzzles.checked = s.puzzlesEnabled !== false;
    if (toggleFreeAnalysis) toggleFreeAnalysis.checked = s.analysisEnabled !== false;
    if (toggleExplainBest) toggleExplainBest.checked = s.spectatorExplainMove !== false;
    syncPuzzlesButtonVisibility();

    let persistChain = Promise.resolve();
    let pendingNightWrites = 0;
    const persistQuick = (eventOrSettings) => {
      // Only a board edit owns the night fields. A queued write must never read
      // an older selection echoed back through storage.onChanged.
      const nightPatch = typeof eventOrSettings?.nightDarkMode === 'boolean'
        ? window.CLGRNight.options(eventOrSettings) : null;
      if (nightPatch) pendingNightWrites++;
      syncPuzzlesButtonVisibility();
      const job = async () => {
        const latest = await chrome.storage.local.get(['reviewSettings', 'playerStatsSettings']);
        const cur = latest.reviewSettings || {};
        const curPs = latest.playerStatsSettings || {};
        const wVal = workersSelect.value === 'auto' ? 'auto' : (parseInt(workersSelect.value, 10) || 'auto');
        const rawEb = evalDepthSelect ? evalDepthSelect.value : '18';
        const nextEbDepth = rawEb === 'infinite' ? 'infinite' : (parseInt(rawEb, 10) || 18);
        const bestMoveEnabled = toggleEvalBestMove ? Boolean(toggleEvalBestMove.checked) : true;
        const statsEnabled = togglePlayerStats ? Boolean(togglePlayerStats.checked) : true;
        if (statsIntervalSelect) {
          statsIntervalSelect.disabled = !statsEnabled;
        }
        const nextDepth = depthTouched || hasDepthOpt
          ? (parseInt(depthSelect.value, 10) || 8)
          : (parseInt(cur.depth, 10) || 8);
        await chrome.storage.local.set({
          reviewSettings: {
            ...cur,
            depth: nextDepth,
            evalBarDepth: nextEbDepth,
            depthUnit: 'moves',
            workers: wVal,
            spectatorEvalBar: Boolean(toggleSpectatorEval.checked),
            spectatorShowBestMove: bestMoveEnabled,
            showBestMove: cur.showBestMove !== false,
            autoWatchGames: toggleAutoWatch ? Boolean(toggleAutoWatch.checked) : false,
            ...nightPatch,
            playerStatsEnabled: statsEnabled,
            puzzlesEnabled: Boolean(toggleFreePuzzles.checked),
            analysisEnabled: toggleFreeAnalysis ? Boolean(toggleFreeAnalysis.checked) : true,
            spectatorExplainMove: toggleExplainBest ? Boolean(toggleExplainBest.checked) : true,
            openMode: 'tab'
          },
          playerStatsSettings: {
            ...curPs,
            enabled: statsEnabled,
            timeInterval: statsIntervalSelect ? statsIntervalSelect.value : (curPs.timeInterval || 'last 12 hours')
          }
        });
      };
      persistChain = persistChain.then(job, job).finally(() => {
        if (nightPatch) pendingNightWrites--;
      });
      return persistChain;
    };

    depthSelect.addEventListener('change', () => {
      depthTouched = true;
      persistQuick();
    });
    if (evalDepthSelect) evalDepthSelect.addEventListener('change', persistQuick);
    workersSelect.addEventListener('change', persistQuick);
    toggleSpectatorEval.addEventListener('change', persistQuick);
    if (toggleEvalBestMove) toggleEvalBestMove.addEventListener('change', persistQuick);
    if (toggleAutoWatch) toggleAutoWatch.addEventListener('change', persistQuick);
    chrome.storage.onChanged?.addListener((changes, area) => {
      if (area !== 'local' || !changes.reviewSettings || pendingNightWrites) return;
      const next = changes.reviewSettings.newValue || {};
      nightEditor.update(next);
      window.CLGRNight.apply(document.documentElement, next);
    });
    if (togglePlayerStats) togglePlayerStats.addEventListener('change', persistQuick);
    if (statsIntervalSelect) statsIntervalSelect.addEventListener('change', persistQuick);
    toggleFreePuzzles.addEventListener('change', persistQuick);
    if (toggleExplainBest) toggleExplainBest.addEventListener('change', persistQuick);
    if (toggleFreeAnalysis) {
      toggleFreeAnalysis.addEventListener('change', async () => {
        await persistQuick();
        primaryActions.classList.add('hidden');
        studioActions.classList.add('hidden');
        if (toggleFreeAnalysis.checked) await inspectCurrentChessComTab();
      });
    }
  }

  async function inspectCurrentChessComTab() {
    await inspectCurrentChessComTabInner();
    syncAnalysisUi();
  }

  function syncAnalysisUi() {
    if (toggleFreeAnalysis && !toggleFreeAnalysis.checked) {
      primaryActions.classList.add('hidden');
      studioActions.classList.add('hidden');
      if (statusCard && statusSubtitle && !statusCard.classList.contains('locked')) {
        statusSubtitle.textContent = 'Free Game Analysis is off.';
      }
    }
  }

  async function inspectCurrentChessComTabInner() {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentWindowTab = activeTab || null;

    const isChessCom = Boolean(activeTab?.url && /^https:\/\/([^/]+\.)?chess\.com\//i.test(activeTab.url));
    if (!isChessCom || !activeTab?.id) {
      statusCard.className = 'status-card';
      statusTitle.textContent = 'Ready to review';
      statusSubtitle.textContent = 'Open a finished game or import a PGN.';
      studioActions.classList.remove('hidden');
      return;
    }

    let res = null;
    try {
      res = await chrome.tabs.sendMessage(activeTab.id, { type: 'EXTRACT_GAME_FOR_POPUP' });
    } catch {
      try {
        await chrome.runtime.sendMessage({ type: 'ENSURE_TAB_SCRIPTS', tabId: activeTab.id });
        res = await chrome.tabs.sendMessage(activeTab.id, { type: 'EXTRACT_GAME_FOR_POPUP' });
      } catch {}
    }

    if (res && res.theme) {
      const prev = (await chrome.storage.local.get(['lastSyncedTheme'])).lastSyncedTheme || {};
      await chrome.storage.local.set({ lastSyncedTheme: { ...prev, ...res.theme } });
    }

    const hasTerminalPayload = Boolean(
      res &&
      res.ok &&
      res.payload &&
      res.isOngoing !== true &&
      res.isLiveGame !== true &&
      res.payload.isFinished === true &&
      /^(1-0|0-1|1\/2-1\/2|½-½)$/.test(String(res.payload.result || '').trim())
    );
    if (hasTerminalPayload) {
      detectedPayload = res.payload;
      const w = res.payload.players?.white?.username || 'White';
      const b = res.payload.players?.black?.username || 'Black';
      const wR = res.payload.players?.white?.rating ? ` (${res.payload.players.white.rating})` : '';
      const bR = res.payload.players?.black?.rating ? ` (${res.payload.players.black.rating})` : '';
      statusCard.className = 'status-card ready';
      statusTitle.textContent = `Finished Game (${res.payload.result})`;
      statusSubtitle.textContent = `${w}${wR} vs ${b}${bR}`;
      primaryActions.classList.remove('hidden');
      return;
    }

    if (res && res.isSpectating) {
      statusCard.className = 'status-card ready';
      statusTitle.textContent = 'Spectating Live Game';
      statusSubtitle.textContent = toggleSpectatorEval.checked
        ? 'Eval bar active on board.'
        : 'Spectator Eval Bar is off.';
      return;
    }

    if (
      res &&
      (res.isLiveGame ||
        res.isOngoing ||
        res.payload?.isFinished === false ||
        String(res.payload?.result || '').trim() === '*')
    ) {
      statusCard.className = 'status-card locked';
      statusTitle.textContent = 'Live Game Locked';
      statusSubtitle.textContent = 'Unlocks when match ends.';
      return;
    }

    statusCard.className = 'status-card';
    statusTitle.textContent = 'No Finished Game';
    const specHint =
      res?.spectatorReason && res.spectatorReason !== 'Route does not use spectator eval bar.'
        ? `Eval bar: ${res.spectatorReason}`
        : null;
    statusSubtitle.textContent = specHint || res?.error || 'Open a finished game or paste a PGN.';
    studioActions.classList.remove('hidden');
  }

  let actionBusy = false;
  document.getElementById('btn-open-tab').addEventListener('click', async () => {
    if (actionBusy || !detectedPayload) return;
    actionBusy = true;
    try {
      await saveGameAndOpenInNewTab(detectedPayload);
    } finally {
      actionBusy = false;
    }
  });

  document.getElementById('btn-open-studio').addEventListener('click', async () => {
    if (actionBusy) return;
    actionBusy = true;
    try {
      await openExtensionPageInNewTab('src/review/review.html');
    } finally {
      actionBusy = false;
    }
  });

  btnOpenPuzzles.addEventListener('click', async () => {
    if (actionBusy) return;
    actionBusy = true;
    try {
      await openExtensionPageInNewTab('src/puzzles/puzzles.html');
    } finally {
      actionBusy = false;
    }
  });

  if (btnGrantPermissions) {
    btnGrantPermissions.addEventListener('click', async () => {
      if (!chrome.permissions?.request) return;
      try {
        const granted = await chrome.permissions.request({ origins: REQUIRED_HOST_ORIGINS });
        if (granted) {
          permissionCard?.classList.add('hidden');
          const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (activeTab?.id && activeTab?.url && /^https:\/\/([^/]+\.)?chess\.com\//i.test(activeTab.url)) {
            try {
              await chrome.runtime.sendMessage({ type: 'ENSURE_TAB_SCRIPTS', tabId: activeTab.id });
            } catch {}
          }
          await inspectCurrentChessComTab();
        }
      } catch (err) {
        showError(err?.message || 'Could not grant site access permissions.');
      }
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const manifest = chrome.runtime.getManifest?.();
    const vEl = document.getElementById('ext-version-pill');
    if (manifest?.version && vEl) vEl.textContent = `v${manifest.version}`;

    await checkHostPermissions();
    await loadQuickSettings();
    await inspectCurrentChessComTab();
  });
})();
