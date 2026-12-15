// Shared by Review Studio, the Chrome worker and the Firefox event page.
(function () {
  'use strict';

  function computeReportCacheKey(parsed, depth) {
    if (!parsed?.moves?.length) return '';
    // A site signature or opening alone cannot identify a game or its clock data.
    return JSON.stringify([
      'review-v2.5.1', depth, parsed.startFen, parsed.result, parsed.headers,
      parsed.moves.map((m) => [m.uci || m.san, m.clock, m.comment])
    ]);
  }

  function personalSide(game, username) {
    const me = String(username || '').trim().toLowerCase();
    if (!me) return ['w', 'b'].includes(game?.userColor) ? game.userColor : null;
    if (['white', 'black', 'opponent', '?'].includes(me)) return null;
    const matches = (side) => game?.players?.[side]?.username?.trim().toLowerCase() === me;
    if (matches('white') === matches('black')) return null;
    return matches('white') ? 'w' : 'b';
  }

  function personalOutcome(game, username) {
    const side = personalSide(game, username);
    if (!side) return 'other';
    const result = String(game.result || '').trim();
    if (result === '1/2-1/2' || result === '½-½') return 'draw';
    if (result !== '1-0' && result !== '0-1') return 'other';
    return (result === '1-0') === (side === 'w') ? 'win' : 'loss';
  }

  function computeOrphanedGameStorageKeys(storage, recentGames = [], latestGame = null) {
    const keys = Array.isArray(storage) ? storage : Object.keys(storage || {});
    const keep = new Set([...recentGames, latestGame].filter((g) => g?.id).map((g) => 'game_' + g.id));
    return keys.filter((key) => key.startsWith('game_') && !keep.has(key));
  }

  // One queue per background context. Review tabs send changes here instead of
  // writing back snapshots of recentGames that may have gone stale.
  function createGameLibrary(storage) {
    let queue = Promise.resolve();
    let seq = 0;
    let swept = false;
    async function apply({ action, payload, meta }) {
      const data = await storage.get(['recentGames', 'latestGame', 'lastSyncedTheme']);
      const list = Array.isArray(data.recentGames) ? data.recentGames : [];
      let latest = data.latestGame || null;
      let recent;
      let entry;
      const updates = {};
      if (action === 'clear') {
        recent = [];
        latest = null;
      } else if (action === 'remove') {
        const matches = (g) => payload.id ? g.id === payload.id :
          g.savedAt === payload.savedAt && g.pgn === payload.pgn;
        recent = list.filter((g) => !matches(g));
        if (latest && matches(latest)) latest = recent[0] || null;
      } else if (action === 'save' || action === 'summary') {
        const saving = action === 'save';
        const index = list.findIndex((g) => payload.id ? g.id === payload.id :
          g.pgn === payload.pgn && (!saving || g.sourceUrl === payload.sourceUrl ||
            (payload.gameSignature && payload.gameSignature === g.gameSignature)));
        const prev = list[index];
        // An analysis finishing after deletion must not recreate its game.
        if (!saving && payload.id && !prev) return null;
        const id = prev?.id || (Date.now() + '_' + (++seq));
        entry = {
          ...prev, ...(saving || !prev ? payload : {}), id,
          savedAt: saving || !prev ? new Date().toISOString() : prev.savedAt
        };
        if (!saving) {
          entry.cachedAccuracy = meta.cachedAccuracy;
          entry.cachedRating = meta.cachedRating;
          entry.cachedOpening = meta.cachedOpening;
        }
        if (saving || !prev) {
          recent = [entry, ...list.filter((_, i) => i !== index)].slice(0, 30);
        } else {
          recent = list.slice();
          recent[index] = entry;
        }
        if (saving || latest?.id === id) latest = entry;
        if (saving && payload.theme) updates.lastSyncedTheme = { ...data.lastSyncedTheme, ...payload.theme };
        updates['game_' + id] = entry;
      } else {
        throw new Error('Unknown game library operation');
      }
      let keys;
      if (action === 'clear' || !swept) {
        keys = storage.getKeys ? await storage.getKeys() : Object.keys(await storage.get(null));
      } else {
        keys = [...list, data.latestGame].filter((g) => g?.id).map((g) => 'game_' + g.id);
      }
      const remove = computeOrphanedGameStorageKeys(keys, recent, latest);
      if (!latest) remove.push('latestGame');
      if (action === 'clear') remove.push('cachedReportsBySig');
      await storage.set({ ...updates, recentGames: recent, latestGame: latest });
      if (remove.length) await storage.remove([...new Set(remove)]);
      swept = true;
      return entry?.id || null;
    }

    return (change) => {
      const task = queue.then(() => apply(change));
      queue = task.catch(() => {});
      return task;
    };
  }

  const api = { createGameLibrary, computeOrphanedGameStorageKeys, computeReportCacheKey, personalSide, personalOutcome };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.CLGRGameLibrary = api;
})();
