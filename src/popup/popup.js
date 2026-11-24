/**
 * Top-Right Browser Extension Popup for Chess.com Local Game Review (v2.1.0).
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
  const toggleUseGpu = document.getElementById('popup-use-gpu');
  const toggleSpectatorEval = document.getElementById('toggle-spectator-eval');
  const toggleFreePuzzles = document.getElementById('toggle-free-puzzles');
  const btnOpenPuzzles = document.getElementById('btn-open-puzzles');

  function showError(msg) {
    errorEl.textContent = msg;
    errorEl.classList.remove('hidden');
  }

  function populateThreadOptions(selectedVal, useGpu = true) {
    const hw = Math.max(1, Math.min(32, Math.floor(navigator.hardwareConcurrency || 4)));
    const rec = hw <= 2 ? hw : (useGpu ? Math.max(2, Math.min(8, Math.round(hw * 0.65))) : Math.max(2, Math.min(8, Math.ceil(hw * 0.75))));
    const presets = new Set([1, 2, 3, 4, 6, 8, 12, 16, rec, hw]);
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
      opt.textContent = `${n} Thread${n > 1 ? 's' : ''}${n === hw && hw > 4 ? ' (Max)' : ''}`;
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
    const stored = await chrome.storage.local.get(['reviewSettings']);
    const s = stored.reviewSettings || {};
    depthSelect.value = String(s.depth || 16);
    const ebDepth = s.evalBarDepth === 'infinite' || s.evalBarDepth === 0 ? 'infinite' : String(s.evalBarDepth || 22);
    if (evalDepthSelect) {
      evalDepthSelect.value = Array.from(evalDepthSelect.options).some((o) => o.value === ebDepth) ? ebDepth : '22';
    }
    populateThreadOptions(s.workers || 'auto', s.useGpu !== false);
    if (toggleUseGpu) {
      toggleUseGpu.checked = s.useGpu !== false;
    }

    // Both feature toggles default to ON unless explicitly set false
    toggleSpectatorEval.checked = s.spectatorEvalBar !== false;
    toggleFreePuzzles.checked = s.puzzlesEnabled !== false;
    syncPuzzlesButtonVisibility();

    const persistQuick = async () => {
      syncPuzzlesButtonVisibility();
      const cur = (await chrome.storage.local.get(['reviewSettings'])).reviewSettings || {};
      const wVal = workersSelect.value === 'auto' ? 'auto' : (parseInt(workersSelect.value, 10) || 'auto');
      const rawEb = evalDepthSelect ? evalDepthSelect.value : '22';
      const nextEbDepth = rawEb === 'infinite' ? 'infinite' : (parseInt(rawEb, 10) || 22);
      await chrome.storage.local.set({
        reviewSettings: {
          ...cur,
          depth: parseInt(depthSelect.value, 10) || 16,
          evalBarDepth: nextEbDepth,
          workers: wVal,
          useGpu: toggleUseGpu ? Boolean(toggleUseGpu.checked) : true,
          spectatorEvalBar: Boolean(toggleSpectatorEval.checked),
          puzzlesEnabled: Boolean(toggleFreePuzzles.checked),
          openMode: 'tab'
        }
      });
    };

    depthSelect.addEventListener('change', persistQuick);
    if (evalDepthSelect) evalDepthSelect.addEventListener('change', persistQuick);
    workersSelect.addEventListener('change', persistQuick);
    if (toggleUseGpu) {
      toggleUseGpu.addEventListener('change', () => {
        populateThreadOptions(workersSelect.value, toggleUseGpu.checked);
        persistQuick();
      });
    }
    toggleSpectatorEval.addEventListener('change', persistQuick);
    toggleFreePuzzles.addEventListener('change', persistQuick);
  }

  async function inspectCurrentChessComTab() {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentWindowTab = activeTab || null;

    const isChessCom = Boolean(activeTab?.url && /^https:\/\/([^/]+\.)?chess\.com\//i.test(activeTab.url));
    if (!isChessCom || !activeTab?.id) {
      statusCard.className = 'status-card';
      statusTitle.textContent = 'No Chess.com Game Open';
      statusSubtitle.textContent = 'Open a finished game or paste a PGN.';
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
    statusSubtitle.textContent = res?.error || 'Open a finished game or paste a PGN.';
    studioActions.classList.remove('hidden');
  }

  document.getElementById('btn-open-tab').addEventListener('click', async () => {
    if (!detectedPayload) return;
    await saveGameAndOpenInNewTab(detectedPayload);
  });

  document.getElementById('btn-open-studio').addEventListener('click', async () => {
    await openExtensionPageInNewTab('src/review/review.html');
  });

  btnOpenPuzzles.addEventListener('click', async () => {
    await openExtensionPageInNewTab('src/puzzles/puzzles.html');
  });

  document.addEventListener('DOMContentLoaded', async () => {
    const manifest = chrome.runtime.getManifest?.();
    const vEl = document.getElementById('ext-version-pill');
    if (manifest?.version && vEl) vEl.textContent = `v${manifest.version}`;

    await Promise.all([loadQuickSettings(), inspectCurrentChessComTab()]);
  });
})();
