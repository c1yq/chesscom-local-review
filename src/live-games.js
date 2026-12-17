/* Shared by Auto-Watch and favorite alerts. Only use live games from the requested account. */
(function (root) {
  'use strict';
  function gameId(game, key, exclude) {
    const raw = game?.[key];
    if (typeof raw !== 'string' && !Number.isSafeInteger(raw)) return null;
    const id = String(raw).trim();
    if (!/^[1-9]\d{4,17}$/.test(id) || id === String(exclude)) return null;
    if (game.isGameOver || game.isFinished || game.isDaily || game.isAborted ||
        /daily|puzzle|computer/i.test([game.type, game.gameType, game.timeClass].join(' ')) ||
        /^(?:finished|complete|completed|ended|aborted|cancelled|canceled|gameover)$/i.test(String(game.status).trim()) ||
        /^(?:1-0|0-1|1\/2-1\/2|½-½)$/.test(String(game.result).trim())) return null;
    return id;
  }

  function liveId(data, uuid, exclude) {
    const users = data?.users;
    if (!Array.isArray(users)) return null;
    const account = user => user?.uuid || user?.userUuid ||
      (typeof user?.id === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(user.id) ? user.id : null);
    // Some presence responses omit account IDs for a single-user request.
    const user = uuid ? users.find(u => account(u) === uuid) ||
      (users.length === 1 && !account(users[0]) ? users[0] : null) : users.length === 1 ? users[0] : null;
    const games = user?.activityContext?.games;
    if (!Array.isArray(games)) return null;
    for (const game of games) {
      const id = gameId(game, 'numericId', exclude);
      if (id) return id;
    }
    return null;
  }

  function topId(list, username, exclude) {
    const name = String(username || '').trim().toLowerCase();
    if (!name || !Array.isArray(list)) return null;
    for (const game of list) {
      const id = gameId(game, 'legacyId', exclude);
      if (id && Array.isArray(game.players) &&
          game.players.some(p => String(p?.username || '').trim().toLowerCase() === name)) return id;
    }
    return null;
  }

  const api = { liveId, topId };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CLGRLiveGames = api;
})(globalThis);
