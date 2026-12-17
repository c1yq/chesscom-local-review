/**
 * Top-Right Browser Extension Popup for Chess.com Local Game Review.
 * - Opens games or Free Puzzles strictly in a NEW TAB inside the active browser window.
 * - Enforces anti-cheat lock when a live Chess.com game is still in progress.
 */
(function () {
  let persistChain = Promise.resolve();
  let detectedPayload = null;
  let currentWindowTab = null;
  const notebook = window.PositionNotebook?.init(openExtensionPageInNewTab);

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

    const selected = Number(selectedVal);
    if (Number.isInteger(selected) && selected > 0 && selected <= 32 && !valid.includes(selected)) {
      valid.push(selected);
      valid.sort((a, b) => a - b);
    }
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
    await persistChain;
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

  function updateSummaries() {
    const depth = evalDepthSelect.value;
    document.getElementById('spectating-summary').textContent = !toggleSpectatorEval.checked
      ? 'Eval off' : depth === 'infinite' ? 'Unlimited' : 'Depth ' + depth;
    document.getElementById('player-summary').textContent = togglePlayerStats.checked
      ? statsIntervalSelect.value.replace(/^last /, 'Last ') : 'Off';
    document.getElementById('tools-summary').textContent = toggleFreeAnalysis.checked
      ? 'Depth ' + depthSelect.value : toggleFreePuzzles.checked ? 'Puzzles' : 'Tools off';
  }

  function syncSpectatorSettings(settings) {
    const raw = settings.evalBarDepth;
    const depth = parseInt(raw, 10);
    evalDepthSelect.value = ['infinite', 'unlimited', 0].includes(raw)
      ? 'infinite'
      : settings.depthUnit === 'moves' && [8, 12, 14, 18].includes(depth) ? String(depth) : '18';
    toggleSpectatorEval.checked = settings.spectatorEvalBar !== false;
    toggleEvalBestMove.checked = settings.spectatorShowBestMove !== false;
    toggleAutoWatch.checked = settings.autoWatchGames === true;
    toggleExplainBest.checked = settings.spectatorExplainMove !== false;
    if (spectating) updateSpectatorStatus();
  }

  async function loadQuickSettings() {
    const stored = await chrome.storage.local.get(['reviewSettings', 'playerStatsSettings']);
    const rawS = stored.reviewSettings || {};
    const ps = stored.playerStatsSettings || {};
    const migratedDepth = rawS.depthUnit === 'moves'
      ? Math.max(4, Math.min(20, parseInt(rawS.depth, 10) || 8))
      : Math.max(6, Math.min(18, Math.round((parseInt(rawS.depth, 10) || 16) / 2)));
    const s = { ...rawS, depth: migratedDepth };

    const hasDepthOpt = Array.from(depthSelect.options).some((o) => o.value === String(s.depth));
    if (!hasDepthOpt) depthSelect.add(new Option('Depth ' + s.depth, String(s.depth)));
    depthSelect.value = String(s.depth);
    populateThreadOptions(s.workers || 'auto');
    syncSpectatorSettings(s);
    const nightEditor = window.createNightEditor(document.getElementById('night-editor'), toggleNightMode, s, (settings) => {
      saveChanges(settings);
    });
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
    syncPuzzlesButtonVisibility();

    updateSummaries();
    document.getElementById('home-menu').addEventListener('change', updateSummaries);
    const edit = document.getElementById('edit-night');
    const editor = document.getElementById('night-editor');
    edit.addEventListener('click', () => {
      editor.hidden = !editor.hidden;
      edit.setAttribute('aria-expanded', String(!editor.hidden));
      if (!editor.hidden) {
        editor.querySelector('.night-design').open = true;
        editor.parentElement.scrollIntoView({ block: 'start' });
      }
    });

    // Capture only the changed fields before awaiting storage. Review Studio
    // and the on-board controls share this record with the popup.
    let pendingNightWrites = 0;
    const pending = new Map();
    function saveChanges(reviewPatch, statsPatch) {
      const nightEdit = Object.hasOwn(reviewPatch, 'nightDarkMode');
      if (nightEdit) pendingNightWrites++;
      for (const key of Object.keys(reviewPatch)) pending.set(key, reviewPatch);
      const job = async () => {
        const latest = await chrome.storage.local.get(['reviewSettings', 'playerStatsSettings']);
        const current = latest.reviewSettings || {};
        const updates = {};
        if (Object.keys(reviewPatch).length) {
          const reviewSettings = { ...current };
          if (Object.hasOwn(reviewPatch, 'depth') || Object.hasOwn(reviewPatch, 'evalBarDepth')) {
            if (current.depthUnit !== 'moves') {
              reviewSettings.depth = Math.max(6, Math.min(18, Math.round((parseInt(current.depth, 10) || 16) / 2)));
              reviewSettings.evalBarDepth = ['infinite', 'unlimited', 0].includes(current.evalBarDepth) ? 'infinite' : 18;
              reviewSettings.depthUnit = 'moves';
            }
          }
          updates.reviewSettings = { ...reviewSettings, ...reviewPatch };
        }
        if (statsPatch) updates.playerStatsSettings = { ...latest.playerStatsSettings, ...statsPatch };
        await chrome.storage.local.set(updates);
      };
      persistChain = persistChain.then(job).catch(() => {
        showError('Could not save your settings. Reopen the menu and try again.');
      }).finally(() => {
        if (nightEdit) pendingNightWrites--;
        for (const key of Object.keys(reviewPatch)) {
          if (pending.get(key) === reviewPatch) pending.delete(key);
        }
      });
      return persistChain;
    }

    depthSelect.addEventListener('change', () => saveChanges({ depth: Number(depthSelect.value) }));
    evalDepthSelect.addEventListener('change', () => saveChanges({
      evalBarDepth: evalDepthSelect.value === 'infinite' ? 'infinite' : Number(evalDepthSelect.value)
    }));
    workersSelect.addEventListener('change', () => saveChanges({ workers: Number(workersSelect.value) || 'auto' }));
    toggleSpectatorEval.addEventListener('change', () => {
      saveChanges({ spectatorEvalBar: toggleSpectatorEval.checked });
      if (spectating) updateSpectatorStatus();
    });
    toggleEvalBestMove.addEventListener('change', () => saveChanges({ spectatorShowBestMove: toggleEvalBestMove.checked }));
    toggleExplainBest.addEventListener('change', () => saveChanges({ spectatorExplainMove: toggleExplainBest.checked }));
    toggleAutoWatch.addEventListener('change', () => saveChanges({ autoWatchGames: toggleAutoWatch.checked }));
    togglePlayerStats.addEventListener('change', () => {
      const enabled = togglePlayerStats.checked;
      statsIntervalSelect.disabled = !enabled;
      saveChanges({ playerStatsEnabled: enabled }, { enabled });
    });
    statsIntervalSelect.addEventListener('change', () => saveChanges({}, { timeInterval: statsIntervalSelect.value }));
    toggleFreePuzzles.addEventListener('change', () => {
      syncPuzzlesButtonVisibility();
      saveChanges({ puzzlesEnabled: toggleFreePuzzles.checked });
    });
    toggleFreeAnalysis.addEventListener('change', async () => {
      syncAnalysisUi();
      await saveChanges({ analysisEnabled: toggleFreeAnalysis.checked });
      if (toggleFreeAnalysis.checked) await inspectCurrentChessComTab();
    });
    chrome.storage.onChanged?.addListener((changes, area) => {
      if (area !== 'local' || !changes.reviewSettings) return;
      const next = changes.reviewSettings.newValue || {};
      // Board controls also write these preferences. Keep pending popup edits
      // visible when a slower, earlier storage notification arrives.
      const merged = { ...next };
      for (const [key, patch] of pending) merged[key] = patch[key];
      if (pending.has('evalBarDepth')) merged.depthUnit = 'moves';
      syncSpectatorSettings(merged);
      updateSummaries();
      const current = nightEditor.read();
      const night = window.CLGRNight.options(next);
      if (!pendingNightWrites && Object.keys(night).some(key => night[key] !== current[key])) {
        nightEditor.update(night);
      }
    });
  }

  const recap = document.getElementById('save-recap');
  recap.addEventListener('click', async () => {
    if (recap.hidden || recap.disabled || !detectedPayload) return;
    recap.disabled = true;
    try { await window.downloadGameRecap(detectedPayload); }
    catch { showError('Could not export the recap. Refresh the finished game and try again.'); }
    finally { recap.disabled = false; }
  });
  document.getElementById('open-watch').addEventListener('click', () => openWatch(false));
  document.getElementById('open-favorites').addEventListener('click', () => openWatch(true));
  async function openWatch(favorites) {
    if (actionBusy) return;
    actionBusy = true;
    try {
      await persistChain;
      const path = 'src/watch/watch.html';
      const target = path + (favorites ? '#players' : '#multi');
      const base = chrome.runtime.getURL(path);
      const tabs = await chrome.tabs.query({ currentWindow: true });
      const room = tabs.find(tab => tab.url?.split('#')[0] === base);
      if (!room) return await openExtensionPageInNewTab(target);
      await chrome.tabs.update(room.id, { active: true, url: chrome.runtime.getURL(target) });
      window.close();
    } catch { showError('Could not open the watch room.'); }
    finally { actionBusy = false; }
  }

  const copyButton = document.getElementById('copy-pgn');
  const copyLabel = document.getElementById('copy-label');
  const manualPgn = document.getElementById('manual-pgn');
  const scoreBoard = document.getElementById('scoreboard');
  const gameBoard = document.getElementById('game-board');
  const moveCount = document.getElementById('move-count');
  let resetCopy;
  let inspectionId = 0;

  copyButton.addEventListener('click', async () => {
    const id = inspectionId;
    if (copyButton.hidden || !detectedPayload?.pgn) return;
    const pgn = detectedPayload.pgn;
    clearTimeout(resetCopy);
    try {
      await navigator.clipboard.writeText(pgn);
      if (id !== inspectionId) return;
      manualPgn.hidden = true;
      copyLabel.textContent = 'Copied!';
      resetCopy = setTimeout(() => { copyLabel.textContent = 'Copy PGN'; }, 1800);
    } catch {
      if (id !== inspectionId) return;
      manualPgn.value = pgn;
      manualPgn.hidden = false;
      manualPgn.focus();
      manualPgn.select();
      copyLabel.textContent = 'Press Ctrl+C';
    }
  });

  function showResult(payload, cursor) {
    const replay = notebook?.setGame(payload, cursor);
    const result = String(payload.result).trim();
    const winner = result === '1-0' ? 'white' : result === '0-1' ? 'black' : null;
    statusCard.className = 'status-card ready';
    statusTitle.textContent = winner === 'white' ? 'White won' : winner === 'black' ? 'Black won' : 'Draw';
    statusSubtitle.hidden = true;
    for (const side of ['white', 'black']) {
      const player = payload.players?.[side];
      const name = document.getElementById(side + '-name');
      name.textContent = name.title = player?.username || (side === 'white' ? 'White' : 'Black');
      document.getElementById(side + '-rating').textContent = player?.rating || '';
      document.getElementById(side + '-score').textContent = winner ? (side === winner ? '1' : '0') : '½';
    }
    scoreBoard.hidden = false;
    if (!replay) {
      statusSubtitle.hidden = false;
      statusSubtitle.textContent = 'Could not replay the moves. Refresh the game to retry.';
      return;
    }
    recap.hidden = copyButton.hidden = false;
    const moves = replay.moveCount;
    moveCount.textContent = moves + (moves === 1 ? ' move' : ' moves');
    moveCount.hidden = false;
    gameBoard.replaceChildren(window.PositionNotebook.board(replay.line.at(-1).fen, payload.orientation || 'white'));
    gameBoard.hidden = false;
  }

  let spectating = false;
  function updateSpectatorStatus() {
    statusSubtitle.textContent = toggleSpectatorEval.checked
      ? 'Spectator eval bar is on.'
      : 'Spectator eval bar is off.';
  }

  async function inspectCurrentChessComTab() {
    const id = ++inspectionId;
    notebook?.setGame(null);
    clearTimeout(resetCopy);
    copyLabel.textContent = 'Copy PGN';
    manualPgn.value = '';
    scoreBoard.hidden = gameBoard.hidden = moveCount.hidden = recap.hidden = copyButton.hidden = manualPgn.hidden = true;
    statusSubtitle.hidden = false;
    statusCard.className = 'status-card loading';
    statusTitle.textContent = 'Checking tab...';
    statusSubtitle.textContent = '';
    detectedPayload = null;
    spectating = false;
    primaryActions.classList.add('hidden');
    studioActions.classList.add('hidden');
    try {
      await inspectCurrentChessComTabInner(id);
    } catch {
      if (id !== inspectionId) return;
      statusCard.className = 'status-card';
      statusTitle.textContent = 'Could not read this tab';
      statusSubtitle.textContent = 'Try refreshing the page.';
      studioActions.classList.remove('hidden');
    }
    if (id === inspectionId) syncAnalysisUi();
  }

  function syncAnalysisUi() {
    if (!toggleFreeAnalysis.checked) {
      primaryActions.classList.add('hidden');
      studioActions.classList.add('hidden');
      if (statusCard.classList.contains('idle')) {
        statusCard.className = 'status-card';
        statusTitle.textContent = 'No finished game';
        statusSubtitle.textContent = 'Open a finished game to save a position, copy PGN or download a recap.';
      }
    }
  }

  async function inspectCurrentChessComTabInner(id) {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (id !== inspectionId) return;
    currentWindowTab = activeTab || null;

    const isChessCom = Boolean(activeTab?.url && /^https:\/\/([^/]+\.)?chess\.com\//i.test(activeTab.url));
    if (!isChessCom || !activeTab?.id) {
      statusCard.className = 'status-card idle';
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

    if (id !== inspectionId) return;
    if (res && res.theme) {
      try {
        const prev = (await chrome.storage.local.get(['lastSyncedTheme'])).lastSyncedTheme || {};
        if (id !== inspectionId) return;
        await chrome.storage.local.set({ lastSyncedTheme: { ...prev, ...res.theme } });
      } catch {
        showError('Could not sync your Chess.com theme.');
      }
    }
    if (id !== inspectionId) return;
    const hasTerminalPayload = Boolean(
      res &&
      res.ok &&
      res.payload &&
      res.isSpectating !== true &&
      res.isOngoing !== true &&
      res.isLiveGame !== true &&
      res.payload.isFinished === true &&
      /^(1-0|0-1|1\/2-1\/2|½-½)$/.test(String(res.payload.result || '').trim())
    );
    if (hasTerminalPayload) {
      detectedPayload = res.payload;
      showResult(res.payload, res.boardFen);
      primaryActions.classList.remove('hidden');
      return;
    }

    if (res && res.isSpectating) {
      statusCard.className = 'status-card ready';
      statusTitle.textContent = 'Spectating Live Game';
      spectating = true;
      updateSpectatorStatus();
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
    statusTitle.textContent = 'No finished game';
    const specHint =
      res?.spectatorReason && res.spectatorReason !== 'Route does not use spectator eval bar.'
        ? `Eval bar: ${res.spectatorReason}`
        : null;
    if (!specHint && !res?.error) statusCard.className = 'status-card idle';
    statusSubtitle.textContent = specHint || res?.error || 'Open a finished game or paste a PGN.';
    studioActions.classList.remove('hidden');
  }

  let actionBusy = false;
  document.getElementById('btn-open-tab').addEventListener('click', async () => {
    if (actionBusy || !toggleFreeAnalysis.checked || !detectedPayload) return;
    actionBusy = true;
    try {
      await saveGameAndOpenInNewTab(detectedPayload);
    } catch {
      showError('Could not open this tool. Reopen the menu and try again.');
    } finally {
      actionBusy = false;
    }
  });

  document.getElementById('btn-open-studio').addEventListener('click', async () => {
    if (actionBusy || !toggleFreeAnalysis.checked) return;
    actionBusy = true;
    try {
      await openExtensionPageInNewTab('src/review/review.html');
    } catch {
      showError('Could not open this tool. Reopen the menu and try again.');
    } finally {
      actionBusy = false;
    }
  });

  btnOpenPuzzles.addEventListener('click', async () => {
    if (actionBusy || !toggleFreePuzzles.checked) return;
    actionBusy = true;
    try {
      await openExtensionPageInNewTab('src/puzzles/puzzles.html');
    } catch {
      showError('Could not open this tool. Reopen the menu and try again.');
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

  // Overlay the drag handle only when the browser can track content changes.
  // Scrolling via keyboard, touch and wheel stays native.
  function initScrollHandle() {
    if (!window.ResizeObserver) return;
    const handle = document.getElementById('scroll-handle');
    const page = document.documentElement;
    let travel = 0, range = 0, drag = null;

    function position() {
      const offset = range ? travel * Math.max(0, Math.min(1, window.scrollY / range)) : 0;
      handle.style.transform = 'translateY(' + offset + 'px)';
    }
    function measure() {
      const height = page.clientHeight;
      range = page.scrollHeight - height;
      const track = height - 2 * parseFloat(getComputedStyle(handle).top);
      handle.hidden = range <= 1 || track <= 24 || !Number.isFinite(track);
      if (handle.hidden) return;
      const size = Math.max(24, track * height / page.scrollHeight);
      travel = track - size;
      handle.style.height = size + 'px';
      position();
    }
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || drag) return;
      handle.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, y: event.clientY, scroll: window.scrollY };
    });
    handle.addEventListener('pointermove', event => {
      if (event.pointerId !== drag?.id || !travel) return;
      window.scrollTo(0, drag.scroll + (event.clientY - drag.y) * range / travel);
    });
    handle.addEventListener('lostpointercapture', () => { drag = null; });
    window.addEventListener('scroll', position, { passive: true });
    window.addEventListener('resize', measure);
    window.matchMedia('(forced-colors: active)').addEventListener('change', measure);
    new ResizeObserver(measure).observe(document.body);
    page.classList.add('has-scroll-handle');
    measure();
  }

  document.addEventListener('DOMContentLoaded', async () => {
    initScrollHandle();
    const manifest = chrome.runtime.getManifest?.();
    const vEl = document.getElementById('ext-version-pill');
    if (manifest?.version && vEl) vEl.textContent = `v${manifest.version}`;

    // Keep newly opened settings in view inside the popup's height limit.
    for (const section of document.querySelectorAll('.group')) {
      section.addEventListener('toggle', () => {
        if (section.open) section.scrollIntoView({ block: 'nearest' });
      });
    }
    await checkHostPermissions();
    try {
      await loadQuickSettings();
      await inspectCurrentChessComTab();
    } catch {
      statusTitle.textContent = 'Settings unavailable';
      showError('Could not load your settings. Reopen the extension to retry.');
    }
  });
})();
