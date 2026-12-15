/**
 * Player Stats Overlay for Chess.com (v2.3.0).
 * - Displays recent W/L/D record pills, average accuracy of analyzed games,
 *   client device icon, new-account age warnings, hover/click-pinned lifetime &
 *   all-time accuracy tooltip, inline settings, and post-game +1W/+1L/+1D deltas.
 * - Uses only public/historical Chess.com player stats and archives (100% fair-play safe).
 * - All DOM nodes are constructed via createElement/textContent and tagged with
 *   `data-clgr-ui="true"` so sibling MutationObservers never loop.
 */
(function () {
  const GAME_MODES = ['bullet', 'blitz', 'rapid'];
  const TIME_INTERVALS = {
    'last 6 hours': 6,
    'last 12 hours': 12,
    'last 24 hours': 24,
    'last 3 days': 72,
    'last week': 168,
    'last month': 720
  };
  const SCORE_ORDERS = ['wld', 'wdl'];
  const PILL_SIZES = ['small', 'medium', 'large', 'xlarge'];
  const STATS_STYLES = ['pill', 'box', 'outline', 'text'];

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    showAccuracy: true,
    showDevice: true,
    colorHighlighting: true,
    hideOwnStats: false,
    showAccountAge: true,
    showStreak: true,
    showH2h: true,
    gameModes: [...GAME_MODES],
    timeInterval: 'last 12 hours',
    scoreOrder: 'wld',
    pillSize: 'medium',
    statsStyle: 'text'
  });

  const SETTINGS_STORAGE_KEY = 'playerStatsSettings';
  const META_STORAGE_KEY = 'clgrPlayerMeta';
  const ACCURACY_STORAGE_KEY = 'clgrPlayerAccuracy';
  const H2H_STORAGE_KEY = 'clgrPlayerH2h';
  const MY_ARCHIVE_TTL_MS = 300000;
  const HYDRATE_ENDPOINT =
    'https://www.chess.com/service/player-game-archive-v2/chesscom.game_gateway.v2.GameGatewayService/HydrateGamesByCriteria';
  const MEMBER_BASE_URL = 'https://www.chess.com/member/';
  const PUB_PLAYER_BASE_URL = 'https://api.chess.com/pub/player/';
  const CACHE_TTL_MS = 300000;
  const POST_GAME_RETRY_DELAYS = [2000, 8000, 20000];
  const DELTA_DISPLAY_MS = 6000;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const ICON_PATHS = {
    settings: [
      'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
      'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z'
    ],
    back: ['M15 18l-6-6 6-6'],
    external: [
      'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
      'M15 3h6v6',
      'M10 14 21 3'
    ],
    info: [
      'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z',
      'M12 16v-4',
      'M12 8h.01'
    ],
    pc: [
      'M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
      'M8 21h8',
      'M12 17v4'
    ],
    phone: [
      'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z',
      'M11 18h2'
    ],
    flame: [
      'M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z'
    ],
    snow: [
      'M12 2v20',
      'M4.93 7l14.14 10',
      'M19.07 7L4.93 17',
      'M10 4l2 2 2-2',
      'M10 20l2-2 2 2'
    ],
    swords: [
      'M14.5 17.5L3 6V3h3l11.5 11.5',
      'M13 19l6-6',
      'M16 16l4 4',
      'M19 21l2-2',
      'M14.5 6.5L18 3h3v3l-3.5 3.5',
      'M5 14l4 4',
      'M7 17l-3 3',
      'M3 19l2 2'
    ]
  };

  const MODE_ICON_PATHS = {
    bullet: [
      'm7.17 15.3 1.43 1.47-8.27 6.9zm-6.87 2.3 4.5-6 .9 2zm10.47-7.5c3.47-3.6 5.93-5.2 8.7-6.4-2.4 0-5.3.37-9.8 4.6.03.5.7 1.47 1.1 1.8zm11.06-7.93s.23 1.1.23 2.77c0 2.67-.67 6.83-4.17 10.33l-2.17 2.17c-.67.67-1.33.6-2.13.27l-7.47 6.3 9.8-12.17-5.23 4.03c-.43-.4-.93-.83-1.33-1.23-1.73-1.7-4.13-5-2.77-6.37l2.2-2.13c3.53-3.5 7.63-4.2 10.3-4.2 1.63 0 2.73.23 2.73.23zm0 0'
    ],
    blitz: [
      'm5.77 15c-1.03 0-1.37-.4-1.2-1.4l1.53-10.2c.17-1 .63-1.4 1.67-1.4h5.8c1.03 0 1.33.4 1.07 1.37l-3.23 11.63zm13.06-6c1.03 0 1.2.33.57 1.13l-9.67 12.73c-1.23 1.63-1.6 1.47-1.27-.57l2.2-13.3zm0 0'
    ],
    rapid: [
      'm11.97 14.63c-.9 0-1.87-.73-1.5-2.23l1.03-4.4h1l1.03 4.37c.37 1.53-.63 2.27-1.57 2.27zm.03 7.87c-5.23 0-9.5-4.27-9.5-9.5s4.27-9.5 9.5-9.5 9.5 4.27 9.5 9.5-4.27 9.5-9.5 9.5zm0-3c4 0 6.5-2.5 6.5-6.5s-2.5-6.5-6.5-6.5-6.5 2.5-6.5 6.5 2.5 6.5 6.5 6.5zm-1.5-14.27v-4.23h3v4.23zm5-3.23h-7c0-1.7.43-2 3.5-2s3.5.3 3.5 2zm0 0'
    ]
  };

  class HttpStatusError extends Error {
    constructor(status, url) {
      super(`Request to ${url} failed with status ${status}`);
      this.status = status;
    }
  }

  class NetworkRequestError extends Error {}
  class CancelledOperationError extends Error {}

  function isRetryableError(err) {
    return (
      err instanceof NetworkRequestError ||
      (err instanceof HttpStatusError && (err.status >= 500 || err.status === 429))
    );
  }

  function normalizePlayerStatsSettings(raw) {
    const input = raw && typeof raw === 'object' ? raw : {};
    const out = {
      ...DEFAULT_SETTINGS,
      gameModes: [...DEFAULT_SETTINGS.gameModes]
    };

    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (typeof DEFAULT_SETTINGS[key] === 'boolean' && typeof input[key] === 'boolean') {
        out[key] = input[key];
      }
    }

    if (
      Array.isArray(input.gameModes) &&
      input.gameModes.length > 0 &&
      input.gameModes.every((m) => GAME_MODES.includes(m))
    ) {
      out.gameModes = [...new Set(input.gameModes)];
    }
    if (typeof input.timeInterval === 'string' && input.timeInterval in TIME_INTERVALS) {
      out.timeInterval = input.timeInterval;
    }
    if (SCORE_ORDERS.includes(input.scoreOrder)) {
      out.scoreOrder = input.scoreOrder;
    }
    if (PILL_SIZES.includes(input.pillSize)) {
      out.pillSize = input.pillSize;
    }
    if (STATS_STYLES.includes(input.statsStyle)) {
      out.statsStyle = input.statsStyle;
    }
    return out;
  }

  function isSupportedPlayerStatsPath(pathname) {
    return /^\/(play\/online|play\/arena|game|live\/game|daily\/game|analysis\/game\/(live|daily)|watch|tv|events|live)(\/|$)/i.test(
      String(pathname || '')
    );
  }

  function normalizeResult(raw) {
    const s = String(raw || '').toUpperCase();
    if (s.includes('WIN')) return 'win';
    if (/DRAW|AGREE|STALEMATE|REPETITION|INSUFFICIENT|50|FIFTY/.test(s)) return 'draw';
    if (/LOS[ET]|TIMEOUT|RESIGN|ABANDON|CHECKMATE/.test(s)) return 'loss';
    return undefined;
  }

  function normalizeTimeClass(raw) {
    const s = String(raw || '').toLowerCase();
    if (s.includes('bullet')) return 'bullet';
    if (s.includes('blitz')) return 'blitz';
    if (s.includes('rapid') || s.includes('classical')) return 'rapid';
    return undefined;
  }

  function parseFiniteNumber(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
    if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    }
    return undefined;
  }

  function extractPlayerRating(playerObj) {
    if (!playerObj || typeof playerObj !== 'object') return undefined;
    for (const key of ['ratingAfter', 'rating', 'elo']) {
      const n = parseFiniteNumber(playerObj[key]);
      if (n !== undefined && n > 0) return Math.round(n);
    }
    return undefined;
  }

  function extractPlayerRatingDiff(playerObj) {
    if (!playerObj || typeof playerObj !== 'object') return undefined;
    for (const key of ['ratingDiff', 'ratingChange']) {
      const n = parseFiniteNumber(playerObj[key]);
      if (n !== undefined) return Math.round(n);
    }
    return undefined;
  }

  function hydrateGameEntry(item) {
    if (!item?.game?.chessGame?.whitePlayer || !item?.game?.chessGame?.blackPlayer) {
      return null;
    }
    const g = item.game;
    const am = item.analysisMetadata;
    const w = g.chessGame.whitePlayer;
    const b = g.chessGame.blackPlayer;
    const rawEnd = g.endedAt;
    const parsedEnd =
      typeof rawEnd === 'number'
        ? rawEnd > 0 && rawEnd < 1e12
          ? rawEnd * 1000
          : rawEnd
        : new Date(rawEnd).getTime();
    const endTime = Number.isFinite(parsedEnd) ? parsedEnd : 0;
    return {
      id: g.legacyId ?? g.key,
      endTime,
      mode: normalizeTimeClass(g.timeClass),
      white: {
        username: w.displayName ?? '',
        result: normalizeResult(w.result),
        accuracy: am?.whitePlayerMetadata?.accuracy ?? undefined,
        client: w.client,
        rating: extractPlayerRating(w),
        ratingDiff: extractPlayerRatingDiff(w)
      },
      black: {
        username: b.displayName ?? '',
        result: normalizeResult(b.result),
        accuracy: am?.blackPlayerMetadata?.accuracy ?? undefined,
        client: b.client,
        rating: extractPlayerRating(b),
        ratingDiff: extractPlayerRatingDiff(b)
      }
    };
  }

  function computeFormAndStreak(games, username, enabledModes) {
    const targetLower = String(username || '').toLowerCase();
    const modes = Array.isArray(enabledModes) ? enabledModes : GAME_MODES;
    const matched = [];

    for (const g of Array.isArray(games) ? games : []) {
      if (!g || !g.white || !g.black) continue;
      const isWhite = (g.white.username || '').toLowerCase() === targetLower;
      const isBlack = (g.black.username || '').toLowerCase() === targetLower;
      if (!isWhite && !isBlack) continue;
      const side = isWhite ? g.white : g.black;
      const opp = isWhite ? g.black : g.white;
      if (!side.result || !g.mode || !modes.includes(g.mode)) continue;
      matched.push({
        id: g.id,
        endTime: Number.isFinite(g.endTime) ? g.endTime : 0,
        mode: g.mode,
        result: side.result,
        rating: parseFiniteNumber(side.rating),
        ratingDiff: parseFiniteNumber(side.ratingDiff),
        opponent: opp.username || ''
      });
    }

    matched.sort((a, b) => b.endTime - a.endTime);

    let streakType = null;
    let streakCount = 0;
    if (matched.length > 0 && (matched[0].result === 'win' || matched[0].result === 'loss')) {
      streakType = matched[0].result;
      for (const item of matched) {
        if (item.result === streakType) streakCount++;
        else break;
      }
    }

    const streak = {
      type: streakType,
      count: streakCount,
      isHot: streakType === 'win' && streakCount >= 3,
      isCold: streakType === 'loss' && streakCount >= 3
    };

    const recentForm = matched.slice(0, 10).reverse();

    let sparkline = null;
    const modeCounts = {};
    for (const item of matched) {
      if (item.rating !== undefined) {
        modeCounts[item.mode] = (modeCounts[item.mode] || 0) + 1;
      }
    }
    let primaryMode;
    let bestModeCount = 0;
    for (const item of matched) {
      const c = modeCounts[item.mode] || 0;
      if (c > bestModeCount) {
        bestModeCount = c;
        primaryMode = item.mode;
      }
    }

    if (primaryMode) {
      const ratedInMode = matched
        .filter((item) => item.mode === primaryMode && item.rating !== undefined)
        .slice(0, 20)
        .reverse();
      if (ratedInMode.length >= 2) {
        const pts = ratedInMode.map((item) => item.rating);
        sparkline = {
          kind: 'rating',
          mode: primaryMode,
          points: pts,
          startRating: pts[0],
          endRating: pts[pts.length - 1],
          delta: pts[pts.length - 1] - pts[0]
        };
      } else if (ratedInMode.length === 1 && ratedInMode[0].ratingDiff !== undefined) {
        const cur = ratedInMode[0].rating;
        const diff = ratedInMode[0].ratingDiff;
        const prev = cur - diff;
        sparkline = {
          kind: 'rating',
          mode: primaryMode,
          points: [prev, cur],
          startRating: prev,
          endRating: cur,
          delta: diff
        };
      }
    }

    if (!sparkline && matched.length >= 2) {
      const chrono = matched.slice(0, 20).reverse();
      let net = 0;
      const pts = [];
      for (const item of chrono) {
        if (item.result === 'win') net += 1;
        else if (item.result === 'loss') net -= 1;
        pts.push(net);
      }
      sparkline = {
        kind: 'score',
        mode: undefined,
        points: pts,
        startRating: undefined,
        endRating: undefined,
        delta: pts[pts.length - 1]
      };
    }

    return { streak, recentForm, sparkline };
  }

  function computeHeadToHead(games, myUsername, opponentUsername) {
    const me = String(myUsername || '').trim().toLowerCase();
    const opp = String(opponentUsername || '').trim().toLowerCase();
    if (!me || !opp || me === opp) {
      return { wins: 0, losses: 0, draws: 0, total: 0, games: [] };
    }

    const seen = new Set();
    const matched = [];
    for (const g of Array.isArray(games) ? games : []) {
      if (!g || !g.white || !g.black) continue;
      const w = String(g.white.username || '').trim().toLowerCase();
      const b = String(g.black.username || '').trim().toLowerCase();
      if (!((w === me && b === opp) || (w === opp && b === me))) continue;
      const dedupeKey = g.id ? `id:${g.id}` : `t:${g.endTime}|${w}|${b}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const mySide = w === me ? g.white : g.black;
      if (!mySide.result) continue;
      const numericId = String(g.id ?? '').match(/^\d+$/)?.[0] || '';
      matched.push({
        id: g.id,
        result: mySide.result,
        mode: g.mode,
        endTime: Number.isFinite(g.endTime) ? g.endTime : 0,
        myColor: w === me ? 'w' : 'b',
        url: numericId ? `https://www.chess.com/game/live/${numericId}` : ''
      });
    }

    matched.sort((a, b) => b.endTime - a.endTime);

    let wins = 0;
    let losses = 0;
    let draws = 0;
    for (const m of matched) {
      if (m.result === 'win') wins++;
      else if (m.result === 'loss') losses++;
      else if (m.result === 'draw') draws++;
    }

    return {
      wins,
      losses,
      draws,
      total: wins + losses + draws,
      games: matched.slice(0, 5)
    };
  }

  function parseClientDevice(clientStr) {
    const raw = String(clientStr || '');
    const tokens = raw
      .replace(/[()]/g, ';')
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    const isPhone = /iphone|ipad|ipod|android|mobile|ios|mobi/i.test(raw);
    const pick = (re) => tokens.find((tok) => re.test(tok));
    const browser = pick(/chrome|firefox|safari|edge|opera|browser/i);
    const os = pick(/^(windows|mac|linux|chrome os|ios|android)/i);
    const model = pick(/iphone|ipad|ipod|pixel|galaxy|samsung|xiaomi|oneplus|huawei/i);
    const picked = (isPhone ? [model, os, browser] : [os, browser, model]).filter(
      (val, idx, arr) => Boolean(val) && arr.indexOf(val) === idx
    );
    return {
      platform: isPhone ? 'phone' : 'pc',
      details: picked.length ? picked.join(' · ') : raw.trim()
    };
  }

  /**
   * Takes the most recent `limit` games of `username` (by end time, enabled modes only) and
   * averages the Chess.com accuracy of those that were analyzed.
   * Returns how many games were in the window and how many of them had accuracy data.
   */
  function computeSampleAccuracy(games, username, enabledModes, limit) {
    const targetLower = String(username || '').toLowerCase();
    const modes = Array.isArray(enabledModes) ? enabledModes : GAME_MODES;
    const mine = [];
    for (const g of Array.isArray(games) ? games : []) {
      if (!g || !g.white || !g.black || !g.mode || !modes.includes(g.mode)) continue;
      const side =
        String(g.white.username || '').toLowerCase() === targetLower
          ? g.white
          : String(g.black.username || '').toLowerCase() === targetLower
            ? g.black
            : null;
      if (side && side.result) mine.push({ endTime: g.endTime || 0, accuracy: side.accuracy });
    }
    mine.sort((a, b) => b.endTime - a.endTime);
    const windowGames = limit > 0 ? mine.slice(0, limit) : mine;
    let sum = 0;
    let analyzed = 0;
    for (const g of windowGames) {
      if (Number.isFinite(g.accuracy)) {
        sum += g.accuracy;
        analyzed++;
      }
    }
    return {
      accuracy: analyzed ? Math.round(sum / analyzed) : undefined,
      count: analyzed,
      total: windowGames.length
    };
  }

  function aggregateWindowStats(games, username, enabledModes) {
    const out = {
      wins: 0,
      losses: 0,
      draws: 0,
      games: 0,
      analyzedGames: 0,
      colorSplit: {
        white: { wins: 0, losses: 0, draws: 0, games: 0 },
        black: { wins: 0, losses: 0, draws: 0, games: 0 }
      }
    };
    const targetLower = String(username || '').toLowerCase();
    const modes = Array.isArray(enabledModes) ? enabledModes : GAME_MODES;
    const keyMap = { win: 'wins', loss: 'losses', draw: 'draws' };
    let accuracySum = 0;

    for (const game of Array.isArray(games) ? games : []) {
      if (!game || !game.white || !game.black) continue;
      const isWhite = game.white.username.toLowerCase() === targetLower;
      const isBlack = !isWhite && game.black.username.toLowerCase() === targetLower;
      const side = isWhite ? game.white : isBlack ? game.black : null;
      if (!side) continue;
      if (!out.device && side.client) {
        out.device = parseClientDevice(side.client);
      }
      if (!side.result || !game.mode || !modes.includes(game.mode)) continue;
      const statField = keyMap[side.result];
      if (!statField) continue;
      out[statField]++;
      out.games++;
      const colorBucket = isWhite ? out.colorSplit.white : out.colorSplit.black;
      colorBucket[statField]++;
      colorBucket.games++;
      if (side.accuracy !== undefined && Number.isFinite(side.accuracy)) {
        accuracySum += side.accuracy;
        out.analyzedGames++;
      }
    }

    if (out.analyzedGames > 0) {
      out.accuracy = Math.round(accuracySum / out.analyzedGames);
    }
    const form = computeFormAndStreak(games, username, modes);
    out.streak = form.streak;
    out.recentForm = form.recentForm;
    out.sparkline = form.sparkline;
    return out;
  }

  function computeAccountAge(joinedMs, nowMs = Date.now()) {
    const days = Math.max(0, Math.floor((nowMs - joinedMs) / 86400000));
    return {
      days,
      level: days < 30 ? 'critical' : days < 90 ? 'warning' : undefined
    };
  }

  function formatRelativeAge(days) {
    const plural = (val, unit) => `${val} ${unit}${val === 1 ? '' : 's'}`;
    if (days < 1) return 'today';
    if (days < 60) return plural(days, 'day');
    if (days < 730) return plural(Math.floor(days / 30.44), 'month');
    return plural(Math.floor(days / 365.25), 'year');
  }

  function scoreEntries(stats, order) {
    const w = { key: 'w', value: stats.wins || 0 };
    const l = { key: 'l', value: stats.losses || 0 };
    const d = { key: 'd', value: stats.draws || 0 };
    return order === 'wdl' ? [w, d, l] : [w, l, d];
  }

  function formatScoreOrderLabel(order) {
    return order === 'wdl' ? 'W/D/L' : 'W/L/D';
  }

  function formatScoreString(stats, order, sep = ' / ') {
    return scoreEntries(stats, order)
      .map((entry) => entry.value)
      .join(sep);
  }

  function formatCount(n, noun) {
    return `${Number(n || 0).toLocaleString('en-US')} ${noun}${n === 1 ? '' : 's'}`;
  }

  function capitalize(s) {
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  async function doFetch(url, init) {
    return fetch(url, init);
  }

  async function fetchWithRetry(url, init) {
    for (let attempt = 1; ; attempt++) {
      try {
        let res;
        try {
          res = await doFetch(url, init);
        } catch (err) {
          throw new NetworkRequestError(`Request to ${url} failed: ${String(err)}`);
        }
        if (res.ok) return res;
        throw new HttpStatusError(res.status, url);
      } catch (err) {
        if (!isRetryableError(err) || attempt >= 3) throw err;
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
  }

  let storageQueue = Promise.resolve();
  function enqueueStorageWrite(fn) {
    storageQueue = storageQueue.then(fn, fn);
    return storageQueue;
  }

  async function readStorageMap(key) {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        const res = await chrome.storage.local.get(key);
        return res?.[key] ?? {};
      }
    } catch {}
    return {};
  }

  function writeLruStorageEntry(key, subKey, val, maxEntries) {
    return enqueueStorageWrite(async () => {
      const map = await readStorageMap(key);
      const normKey = subKey.toLowerCase();
      map[normKey] = { ...(map[normKey] || {}), ...val };
      // Refresh LRU order by reinserting at tail
      const merged = map[normKey];
      delete map[normKey];
      map[normKey] = merged;
      const keys = Object.keys(map);
      if (keys.length > maxEntries) {
        for (const k of keys.slice(0, keys.length - maxEntries)) {
          delete map[k];
        }
      }
      try {
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
          await chrome.storage.local.set({ [key]: map });
        }
      } catch {}
    });
  }

  function replaceLruStorageEntry(key, subKey, val, maxEntries) {
    return enqueueStorageWrite(async () => {
      const map = await readStorageMap(key);
      const normKey = subKey.toLowerCase();
      delete map[normKey];
      map[normKey] = val;
      const keys = Object.keys(map);
      if (keys.length > maxEntries) {
        for (const k of keys.slice(0, keys.length - maxEntries)) {
          delete map[k];
        }
      }
      try {
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
          await chrome.storage.local.set({ [key]: map });
        }
      } catch {}
    });
  }

  async function readSettingsFromStorage() {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        const res = await chrome.storage.local.get([SETTINGS_STORAGE_KEY, 'reviewSettings']);
        const base = normalizePlayerStatsSettings(res?.[SETTINGS_STORAGE_KEY]);
        if (res?.reviewSettings && typeof res.reviewSettings.playerStatsEnabled === 'boolean') {
          base.enabled = res.reviewSettings.playerStatsEnabled;
        }
        return base;
      }
    } catch {}
    return normalizePlayerStatsSettings(undefined);
  }

  async function saveSettingsToStorage(nextSettings) {
    const normalized = normalizePlayerStatsSettings(nextSettings);
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        const res = await chrome.storage.local.get(['reviewSettings']);
        await chrome.storage.local.set({
          [SETTINGS_STORAGE_KEY]: normalized,
          reviewSettings: {
            ...(res?.reviewSettings || {}),
            playerStatsEnabled: normalized.enabled
          }
        });
      }
    } catch {}
    return normalized;
  }

  const UUID_META_RE = /profile-header-container"[^>]*\bdata-user-uuid="([^"]+)"/i;

  async function fetchPlayerUuid(username) {
    const lower = String(username || '').toLowerCase();
    const cached = (await readStorageMap(META_STORAGE_KEY))[lower];
    if (cached?.uuid) return cached.uuid;
    const url = `${MEMBER_BASE_URL}${encodeURIComponent(lower)}`;
    const html = await (await fetchWithRetry(url, { credentials: 'include' })).text();
    const uuid = html.match(UUID_META_RE)?.[1];
    if (!uuid) throw new HttpStatusError(404, url);
    await writeLruStorageEntry(META_STORAGE_KEY, lower, { uuid }, 500);
    return uuid;
  }

  async function fetchPlayerJoinDate(username) {
    const lower = String(username || '').toLowerCase();
    const cached = (await readStorageMap(META_STORAGE_KEY))[lower];
    if (cached?.joined) return cached.joined;
    const url = `${PUB_PLAYER_BASE_URL}${encodeURIComponent(lower)}`;
    const data = await (await fetchWithRetry(url)).json();
    if (!data?.joined) throw new HttpStatusError(404, url);
    const joinedMs = data.joined * 1000;
    await writeLruStorageEntry(META_STORAGE_KEY, lower, { joined: joinedMs }, 500);
    return joinedMs;
  }

  async function fetchLifetimeStats(username) {
    const url = `${PUB_PLAYER_BASE_URL}${encodeURIComponent(String(username || '').toLowerCase())}/stats`;
    const data = await (await fetchWithRetry(url)).json();
    const out = {};
    for (const mode of GAME_MODES) {
      const section = data?.[`chess_${mode}`];
      if (!section?.record) continue;
      const bestRating = section.best?.rating;
      out[mode] = {
        rating: section.last?.rating,
        peak: bestRating
          ? {
              rating: bestRating,
              date: section.best?.date ? section.best.date * 1000 : undefined
            }
          : undefined,
        wins: section.record.win ?? 0,
        losses: section.record.loss ?? 0,
        draws: section.record.draw ?? 0
      };
    }
    return out;
  }

  async function fetchGamesPage(username, uuid, page, pageSize = 50) {
    const res = await fetchWithRetry(HYDRATE_ENDPOINT, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        criteria: {
          username,
          playerId: uuid,
          timeClasses: [
            'TIME_CLASS_HYPERBULLET',
            'TIME_CLASS_BULLET',
            'TIME_CLASS_BLITZ',
            'TIME_CLASS_RAPID',
            'TIME_CLASS_CLASSICAL'
          ],
          isVsComputer: false,
          isVsCoach: false,
          page,
          pageSize
        },
        fieldMask: 'game,analysisMetadata'
      })
    });
    const payload = await res.json();
    const rawList = Array.isArray(payload?.hydratedGames) ? payload.hydratedGames : [];
    const games = rawList.map(hydrateGameEntry).filter(Boolean);
    return {
      games,
      received: rawList.length,
      total: payload?.pagination?.totalSize
    };
  }

  async function fetchWindowGames(username, sinceMs) {
    const uuid = await fetchPlayerUuid(username);
    const collected = [];
    for (let page = 1; page <= 30; page++) {
      const { games, received } = await fetchGamesPage(username, uuid, page, 50);
      collected.push(...games.filter((g) => g.endTime >= sinceMs));
      const oldest = games[games.length - 1];
      if (received < 50 || (oldest && oldest.endTime < sinceMs)) break;
    }
    return collected;
  }

  async function fetchLatestGames(username, pageSize = 10) {
    const uuid = await fetchPlayerUuid(username);
    return (await fetchGamesPage(username, uuid, 1, pageSize)).games;
  }

  class AllTimeAccuracyLoader {
    constructor(username) {
      this.username = username;
      this.status = 'idle';
      this.loaded = 0;
      this.total = undefined;
      this.retrying = false;
      this.result = { modes: {}, fetchedAt: 0 };
      this.page = 1;
      this.counted = new Set();
      this.previous = undefined;
      this.generation = 0;
      this.listeners = new Set();
      this.ready = this.restore();
    }

    whenReady() {
      return this.ready;
    }

    subscribe(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }

    start() {
      if (this.status === 'loading' || this.status === 'done') return;
      this.status = 'loading';
      this.emit();
      this.run(++this.generation);
    }

    reload() {
      if (this.status === 'loading') return;
      this.generation++;
      this.previous = this.result.totalArchived ?? this.result.archived;
      this.result = { modes: {}, fetchedAt: 0 };
      this.loaded = 0;
      this.total = this.previous;
      this.page = 1;
      this.counted.clear();
      this.status = 'idle';
      this.start();
    }

    stop() {
      if (this.status !== 'loading') return;
      this.generation++;
      this.status = 'stopped';
      this.retrying = false;
      this.emit();
    }

    async restore() {
      const cached = (await readStorageMap(ACCURACY_STORAGE_KEY))[this.username.toLowerCase()];
      if (cached && this.status === 'idle') {
        if (cached.archived === undefined) {
          cached.archived = Object.values(cached.modes || {}).reduce(
            (sum, m) => sum + (m?.games ?? 0),
            0
          );
        }
        // Expire caches older than 24h or legacy >1,000-game full caches
        const isExpired = cached.fetchedAt && Date.now() - cached.fetchedAt > 24 * 60 * 60 * 1000;
        const oldSample = cached.sampledLastTenPercent && cached.archived > 500 && cached.sampleVersion !== 2;
        if (isExpired || oldSample || (cached.archived > 1000 && !cached.sampledLastTenPercent)) {
          this.previous = cached.totalArchived ?? cached.archived;
          return;
        }
        this.result = cached;
        this.loaded = this.total = cached.archived;
        this.status = 'done';
        this.emit();
      }
    }

    async run(gen) {
      const isCurrent = () => gen === this.generation;
      try {
        const [uuid, lifetime] = await Promise.all([
          this.patiently(() => fetchPlayerUuid(this.username), isCurrent),
          fetchLifetimeStats(this.username).catch(() => null)
        ]);
        if (!isCurrent()) throw new CancelledOperationError();

        let lifetimeTotal = 0;
        if (lifetime && typeof lifetime === 'object') {
          for (const modeData of Object.values(lifetime)) {
            lifetimeTotal += (modeData?.wins || 0) + (modeData?.losses || 0) + (modeData?.draws || 0);
          }
        }

        let sampleCap = null;
        const initTotal = Math.max(lifetimeTotal, this.knownTotal || 0, this.previous || 0);
        if (initTotal > 1000) {
          sampleCap = Math.max(100, Math.ceil(initTotal * 0.1));
          this.result.sampledLastTenPercent = true;
          this.result.totalArchived = initTotal;
          this.total = sampleCap;
          this.emit();
        }

        // Page offsets depend on pageSize. Trim the last response locally.
        const pageSize = Math.min(500, sampleCap ?? 500);
        for (;;) {
          if (!isCurrent()) throw new CancelledOperationError();
          const { games, received, total } = await this.patiently(
            () => fetchGamesPage(this.username, uuid, this.page, pageSize),
            isCurrent
          );
          if (!isCurrent()) throw new CancelledOperationError();

          // Fallback if lifetime stats were unavailable but archive pagination reported total > 1,000
          if (sampleCap === null && Number.isFinite(total) && total > 1000) {
            sampleCap = Math.max(100, Math.ceil(total * 0.1));
            this.result.sampledLastTenPercent = true;
            this.result.totalArchived = total;
          }

          const remaining = sampleCap !== null ? Math.max(0, sampleCap - this.loaded) : games.length;
          const batch = remaining < games.length ? games.slice(0, remaining) : games;
          this.addGames(batch);
          this.loaded += sampleCap !== null ? Math.min(received, remaining) : received;

          if (sampleCap !== null) {
            this.total = sampleCap;
          } else {
            const totalCandidates = [total, this.total, this.previous].filter(
              (v) => Boolean(v) && v >= this.loaded
            );
            this.total = totalCandidates.length ? Math.max(...totalCandidates) : undefined;
          }

          this.page++;
          if (received < pageSize || (sampleCap !== null && this.loaded >= sampleCap)) break;
          this.emit();
        }
        this.result.sampleVersion = 2;
        this.result.fetchedAt = Date.now();
        this.result.archived = this.loaded;
        this.total = this.loaded;
        this.status = 'done';
        await this.save();
      } catch (err) {
        if (err instanceof CancelledOperationError || !isCurrent()) return;
        console.debug(`[CLGR Player Stats] All-time accuracy failed for ${this.username}`, err);
        this.status = 'failed';
      }
      this.retrying = false;
      this.emit();
    }

    async patiently(fn, isCurrent) {
      for (let attempt = 1; ; attempt++) {
        try {
          const val = await fn();
          if (this.retrying) {
            this.retrying = false;
            this.emit();
          }
          return val;
        } catch (err) {
          if (!isRetryableError(err) || !isCurrent()) throw err;
          if (!this.retrying) {
            this.retrying = true;
            this.emit();
          }
          const delayMs = Math.min(30000, 2000 * 2 ** (attempt - 1));
          await new Promise((r) => setTimeout(r, delayMs));
          if (!isCurrent()) throw new CancelledOperationError();
        }
      }
    }

    addGames(games) {
      const targetLower = this.username.toLowerCase();
      for (const g of games) {
        if (this.counted.has(g.id)) continue;
        this.counted.add(g.id);
        const side =
          g.white.username.toLowerCase() === targetLower
            ? g.white
            : g.black.username.toLowerCase() === targetLower
              ? g.black
              : null;
        if (!side?.result || !g.mode) continue;
        const bucket = (this.result.modes[g.mode] ??= { sum: 0, analyzed: 0, games: 0 });
        bucket.games++;
        if (side.accuracy !== undefined && Number.isFinite(side.accuracy)) {
          bucket.sum += side.accuracy;
          bucket.analyzed++;
        }
      }
    }

    save() {
      return replaceLruStorageEntry(ACCURACY_STORAGE_KEY, this.username, this.result, 100);
    }

    emit() {
      for (const fn of this.listeners) fn();
    }
  }

  /* -------------------- DOM Builders (Safe createElement Only) -------------------- */

  function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    for (const child of children) {
      if (child === undefined || child === null || child === false) continue;
      node.append(typeof child === 'number' ? String(child) : child);
    }
    return node;
  }

  function svgIcon(paths, className = 'clgr-ps-icon') {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', className);
    svg.setAttribute('aria-hidden', 'true');
    for (const d of paths) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      svg.append(path);
    }
    return svg;
  }

  function textSpan(className, text) {
    return el('span', `${className} clgr-ps-text`, text);
  }

  function deviceIcon(platform) {
    const label = platform === 'phone' ? 'Phone' : 'Desktop';
    const icon = svgIcon(ICON_PATHS[platform] || ICON_PATHS.pc, 'clgr-ps-icon clgr-ps-device');
    icon.setAttribute('role', 'img');
    icon.setAttribute('aria-label', label);
    icon.removeAttribute('aria-hidden');
    return icon;
  }

  /* -------------------- Canvas Typography & Subpixel Alignment -------------------- */

  let metricCanvasCtx = null;
  const fontMetricsCache = new Map();

  function measureFontMetrics(cs) {
    const fontKey = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    if (fontMetricsCache.has(fontKey)) return fontMetricsCache.get(fontKey);
    try {
      metricCanvasCtx ??= document.createElement('canvas').getContext('2d');
    } catch {
      metricCanvasCtx = null;
    }
    if (!metricCanvasCtx) return null;
    metricCanvasCtx.font = fontKey;
    const m = metricCanvasCtx.measureText('0123456789');
    if (!m.actualBoundingBoxAscent) return null;
    const metrics = {
      ascent: m.actualBoundingBoxAscent,
      descent: m.actualBoundingBoxDescent
    };
    if (document.fonts?.check?.(fontKey) !== false) {
      fontMetricsCache.set(fontKey, metrics);
    }
    return metrics;
  }

  function readCssPx(node, prop) {
    const val = parseFloat(node.style.getPropertyValue(prop));
    return Number.isFinite(val) ? val : 0;
  }

  function setCssPxIfChanged(node, prop, val) {
    if (val === undefined) return;
    const str = `${val}px`;
    if (node.style.getPropertyValue(prop) !== str) {
      node.style.setProperty(prop, str);
    }
  }

  function alignPillSubpixel(pillHost, usernameNode) {
    const parentFlexColumn = Boolean(
      pillHost.parentElement &&
        getComputedStyle(pillHost.parentElement).flexDirection.startsWith('column')
    );
    let wrappedBelow = false;
    if (!parentFlexColumn && usernameNode) {
      const hr = pillHost.getBoundingClientRect();
      const ur = usernameNode.getBoundingClientRect();
      wrappedBelow = hr.height > 0 && ur.height > 0 && hr.top >= ur.bottom - 1;
    }
    const stacked = parentFlexColumn || wrappedBelow;
    if (pillHost.classList.contains('clgr-ps-stats--stacked') !== stacked) {
      pillHost.classList.toggle('clgr-ps-stats--stacked', stacked);
    }

    const hostRect = pillHost.getBoundingClientRect();
    if (hostRect.height) {
      const dpr = window.devicePixelRatio || 1;
      const top = (hostRect.top - readCssPx(pillHost, '--clgr-ps-snap')) * dpr;
      setCssPxIfChanged(pillHost, '--clgr-ps-snap', Math.round((Math.round(top) - top) / dpr * 100) / 100);
    }

    const probe = pillHost.querySelector('.clgr-ps-probe');
    const scoreText = probe?.parentElement;
    const pillBox = probe?.closest('.clgr-ps-pill');
    if (probe && scoreText && pillBox) {
      const pillRect = pillBox.getBoundingClientRect();
      const fm = measureFontMetrics(getComputedStyle(scoreText));
      if (pillRect.height && fm) {
        const probeBottom =
          probe.getBoundingClientRect().bottom - readCssPx(pillHost, '--clgr-ps-text-shift') - pillRect.top;
        const target = pillRect.height / 2 + (fm.ascent - fm.descent) / 2;
        const dpr = window.devicePixelRatio || 1;
        const shift = Math.round((Math.round(target * dpr) / dpr - probeBottom) * 100) / 100;
        setCssPxIfChanged(pillHost, '--clgr-ps-text-shift', shift);
      }
    }
  }

  /* -------------------- DOM Selectors & Pill Mounting -------------------- */

  const SIDES = ['top', 'bottom'];
  const SIDE_CONTAINER_SELECTORS = {
    top: '.board-layout-top, #board-layout-player-top, .board-layout-player-top',
    bottom: '.board-layout-bottom, #board-layout-player-bottom, .board-layout-player-bottom'
  };
  const USERNAME_SELECTORS = [
    ['.cc-user-username-component', '.cc-user-username-component'],
    ['.user-tagline-compact-username', '.user-tagline-compact-row'],
    ['.user-username-component', '.user-username-component'],
    ['[data-test-element="user-tagline-username"]', '[data-test-element="user-tagline-username"]'],
    ['.user-tagline-username', '.user-tagline-username']
  ];

  function findSideContainer(side, doc = document) {
    return doc.querySelector(SIDE_CONTAINER_SELECTORS[side]);
  }

  function findSideUsernameText(side, doc = document) {
    const container = findSideContainer(side, doc);
    if (!container) return '';
    for (const [sel] of USERNAME_SELECTORS) {
      const txt = container.querySelector(sel)?.textContent?.trim();
      if (txt) return txt;
    }
    return '';
  }

  function findSideUsernameNode(side, doc = document) {
    const container = findSideContainer(side, doc);
    if (!container) return null;
    for (const [sel] of USERNAME_SELECTORS) {
      const node = container.querySelector(sel);
      if (node?.textContent?.trim()) return node;
    }
    return null;
  }

  function findSideMountTarget(side, doc = document) {
    const container = findSideContainer(side, doc);
    if (!container) return null;
    for (const [userSel, anchorSel] of USERNAME_SELECTORS) {
      if (!container.querySelector(userSel)) continue;
      const parent = container.querySelector(anchorSel)?.parentElement;
      if (parent) return parent;
    }
    return null;
  }

  function findPillBySide(side, doc = document) {
    return doc.querySelector(`.clgr-ps-stats[data-side="${side}"]`);
  }

  function removePillBySide(side, doc = document) {
    findPillBySide(side, doc)?.remove();
  }

  function mountOrUpdatePill(side, target, view) {
    let host = findPillBySide(side);
    if (host && host.parentElement !== target) {
      host.remove();
      host = null;
    }
    if (!host) {
      host = el('span', 'clgr-ps-stats');
      host.setAttribute('data-clgr-ui', 'true');
      host.dataset.side = side;
      target.appendChild(host);
    }
    host.clgrPsView = view;

    const sig = JSON.stringify(view);
    if (host.dataset.key === sig) return host;
    host.dataset.key = sig;
    host.dataset.user = view.username;
    host.dataset.size = view.settings.pillSize;
    host.dataset.style = view.settings.statsStyle;

    const { stats, settings } = view;
    const scoreWrap = el(
      'span',
      settings.colorHighlighting ? 'clgr-ps-score clgr-ps-colored' : 'clgr-ps-score'
    );
    scoreEntries(stats, settings.scoreOrder).forEach((entry, idx) => {
      const span = textSpan(`clgr-ps-${entry.key}`, entry.value);
      if (idx === 0) span.append(el('span', 'clgr-ps-probe'));
      if (idx > 0) scoreWrap.append(el('span', 'clgr-ps-sep', '/'));
      scoreWrap.append(span);
    });

    const pill = el('span', 'clgr-ps-pill', scoreWrap);
    if (settings.showAccuracy && stats.accuracy !== undefined) {
      pill.append(textSpan('clgr-ps-acc', `${stats.accuracy}%`));
    }
    if (settings.showDevice && stats.device) {
      pill.append(deviceIcon(stats.device.platform));
    }

    const parts = [pill];
    if (settings.showStreak && stats.streak && stats.streak.count >= 3) {
      const st = stats.streak;
      const stNode = el(
        'span',
        `clgr-ps-streak clgr-ps-streak--${st.type}`,
        svgIcon(ICON_PATHS[st.type === 'win' ? 'flame' : 'snow'], 'clgr-ps-icon clgr-ps-streak-icon'),
        textSpan('clgr-ps-streak-text', `${st.count}${st.type === 'win' ? 'W' : 'L'}`)
      );
      stNode.title = `On a ${st.count}-game ${st.type === 'win' ? 'win' : 'loss'} streak`;
      parts.push(stNode);
    }
    if (settings.showH2h && view.h2h && view.h2h.total > 0) {
      const h2hLabel =
        view.h2h.draws > 0
          ? `H2H ${view.h2h.wins}-${view.h2h.losses}-${view.h2h.draws}`
          : `H2H ${view.h2h.wins}-${view.h2h.losses}`;
      const h2hNode = el('span', 'clgr-ps-h2h', textSpan('clgr-ps-h2h-text', h2hLabel));
      h2hNode.title = `Your Head-to-Head vs ${view.username}: ${view.h2h.wins}W ${view.h2h.losses}L ${view.h2h.draws}D`;
      parts.push(h2hNode);
    }
    if (settings.showAccountAge && view.age?.level === 'critical') {
      parts.push(
        el(
          'span',
          `clgr-ps-age clgr-ps-age--${view.age.level}`,
          textSpan('clgr-ps-age-text', view.age.days < 1 ? 'today' : `${view.age.days}d`)
        )
      );
    }
    if (view.delta) {
      const deltaLabel = { win: '+1W', loss: '+1L', draw: '+1D' }[view.delta.result];
      if (deltaLabel) {
        const deltaNode = textSpan(`clgr-ps-delta clgr-ps-delta--${view.delta.result}`, deltaLabel);
        deltaNode.style.animationDelay = `-${Math.max(0, Date.now() - view.delta.since)}ms`;
        parts.push(deltaNode);
      }
    }

    host.replaceChildren(...parts);
    return host;
  }

  /* -------------------- Inline Settings Form & Tooltip -------------------- */

  const TOGGLE_DEFS = [
    { key: 'showAccuracy', label: 'Show accuracy of analyzed games', needsEnabled: true },
    { key: 'showDevice', label: 'Show device icon', needsEnabled: true },
    { key: 'colorHighlighting', label: 'Color highlighting', needsEnabled: true },
    { key: 'showStreak', label: 'Show win/loss streak badge', needsEnabled: true },
    { key: 'showH2h', label: 'Show Head-to-Head vs opponent', needsEnabled: true },
    { key: 'hideOwnStats', label: 'Hide own stats', needsEnabled: true },
    { key: 'showAccountAge', label: 'Warn about new accounts', needsEnabled: true }
  ];

  function buildInlineSettingsForm(initialSettings, onChange) {
    let draft = { ...initialSettings, gameModes: [...initialSettings.gameModes] };
    const form = el('div', 'clgr-ps-form');

    const patch = (delta) => {
      const focusables = () => form.querySelectorAll('input, button, select');
      const activeIdx = [...focusables()].indexOf(form.ownerDocument.activeElement);
      draft = { ...draft, ...delta };
      renderForm();
      if (activeIdx >= 0) focusables()[activeIdx]?.focus();
      onChange(draft);
    };

    const makeSwitch = (label, checked, disabled, onToggle) => {
      const input = el('input', 'clgr-ps-switch-input');
      input.type = 'checkbox';
      input.setAttribute('role', 'switch');
      input.checked = checked;
      input.disabled = disabled;
      input.addEventListener('change', () => onToggle(input.checked));
      return el(
        'label',
        disabled ? 'clgr-ps-switch is-disabled' : 'clgr-ps-switch',
        el('span', undefined, label),
        input,
        el('span', 'clgr-ps-switch-track')
      );
    };

    const makeField = (label, control) => {
      control.setAttribute('aria-label', label);
      return el('div', 'clgr-ps-field', el('span', 'clgr-ps-field-label', label), control);
    };

    const makeSegmented = (items, isActiveFn, onPick, disabled) => {
      const wrap = el('div', 'clgr-ps-segmented');
      wrap.setAttribute('role', 'group');
      for (const item of items) {
        const active = Boolean(isActiveFn(item.value));
        const btn = el('button', active ? 'is-active' : undefined, item.label);
        btn.type = 'button';
        btn.disabled = disabled;
        btn.setAttribute('aria-pressed', String(active));
        btn.addEventListener('click', () => onPick(item.value));
        wrap.append(btn);
      }
      return wrap;
    };

    const makeIntervalSelect = (current, disabled) => {
      const sel = el('select', 'clgr-ps-select');
      for (const key of Object.keys(TIME_INTERVALS)) {
        const opt = el('option', undefined, capitalize(key));
        opt.value = key;
        opt.selected = key === current;
        sel.append(opt);
      }
      sel.disabled = disabled;
      sel.addEventListener('change', () => patch({ timeInterval: sel.value }));
      return sel;
    };

    const renderForm = () => {
      const off = !draft.enabled;
      const sizeLabels = { small: 'S', medium: 'M', large: 'L', xlarge: 'XL' };
      form.replaceChildren(
        ...TOGGLE_DEFS.map((t) =>
          makeSwitch(t.label, Boolean(draft[t.key]), t.needsEnabled && off, (v) =>
            patch({ [t.key]: v })
          )
        ),
        makeField(
          'Modes',
          makeSegmented(
            GAME_MODES.map((m) => ({ value: m, label: capitalize(m) })),
            (m) => draft.gameModes.includes(m),
            (m) => {
              const has = draft.gameModes.includes(m);
              if (has && draft.gameModes.length === 1) return;
              patch({
                gameModes: GAME_MODES.filter((cand) =>
                  cand === m ? !has : draft.gameModes.includes(cand)
                )
              });
            },
            off
          )
        ),
        makeField(
          'Score',
          makeSegmented(
            SCORE_ORDERS.map((o) => ({ value: o, label: formatScoreOrderLabel(o) })),
            (o) => draft.scoreOrder === o,
            (o) => patch({ scoreOrder: o }),
            off
          )
        ),
        makeField(
          `${formatScoreOrderLabel(draft.scoreOrder)} period`,
          makeIntervalSelect(draft.timeInterval, off)
        ),
        makeField(
          'Style',
          makeSegmented(
            STATS_STYLES.map((st) => ({ value: st, label: capitalize(st) })),
            (st) => draft.statsStyle === st,
            (st) => patch({ statsStyle: st }),
            off
          )
        ),
        makeField(
          'Size',
          makeSegmented(
            PILL_SIZES.map((sz) => ({ value: sz, label: sizeLabels[sz] })),
            (sz) => draft.pillSize === sz,
            (sz) => patch({ pillSize: sz }),
            off
          )
        )
      );
    };

    renderForm();
    return form;
  }

  class PlayerStatsTooltip {
    constructor(deps, doc = document) {
      this.deps = deps;
      this.doc = doc;
      this.bound = new WeakSet();
      this.element = undefined;
      this.side = undefined;
      this.mode = 'stats';
      this.pinned = false;
      this.renderedKey = undefined;
      this.allTimeCtx = undefined;
      this.openTimer = undefined;
      this.closeTimer = undefined;

      this.onPointerDown = (ev) => {
        const pill = this.side && findPillBySide(this.side, this.doc);
        if (!this.element?.contains(ev.target) && !pill?.contains(ev.target)) {
          this.close();
        }
      };

      this.onKeyDown = (ev) => {
        if (ev.key === 'Escape') this.close();
      };

      this.position = () => {
        const pill = this.side && findPillBySide(this.side, this.doc);
        if (!this.element || !pill) return;
        const win = this.doc.defaultView;
        const pr = pill.getBoundingClientRect();
        const tr = this.element.getBoundingClientRect();
        const fitsAbove = pr.top - tr.height - 8 > 0;
        const fitsBelow = pr.bottom + tr.height + 8 < win.innerHeight;
        const placeAbove = this.side === 'bottom' ? fitsAbove || !fitsBelow : !fitsBelow && fitsAbove;
        const rawTop = placeAbove ? pr.top - tr.height - 8 : pr.bottom + 8;
        const maxTop = Math.max(8, win.innerHeight - tr.height - 8);
        this.element.style.top = `${Math.max(8, Math.min(rawTop, maxTop))}px`;
        this.element.style.left = `${Math.max(8, Math.min(pr.left, win.innerWidth - tr.width - 8))}px`;
      };
    }

    bind(pillHost) {
      if (this.bound.has(pillHost)) return;
      this.bound.add(pillHost);
      pillHost.addEventListener('mouseenter', () => {
        clearTimeout(this.closeTimer);
        const side = pillHost.dataset.side;
        if (this.element && this.side === side) return;
        clearTimeout(this.openTimer);
        this.openTimer = setTimeout(() => this.open(side), 250);
      });
      pillHost.addEventListener('mouseleave', () => {
        clearTimeout(this.openTimer);
        this.scheduleClose();
      });
      pillHost.tabIndex = 0;
      pillHost.setAttribute('role', 'button');
      pillHost.setAttribute('aria-label', 'Show player stats details');
      pillHost.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.togglePinned(pillHost.dataset.side);
      });
      pillHost.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          this.togglePinned(pillHost.dataset.side);
        }
      });
    }

    togglePinned(side) {
      clearTimeout(this.openTimer);
      clearTimeout(this.closeTimer);
      if (this.element && this.side === side) {
        if (this.pinned) this.close();
        else this.pinned = true;
      } else {
        this.open(side);
        this.pinned = Boolean(this.element);
      }
    }

    open(side, mode = 'stats') {
      const view = findPillBySide(side, this.doc)?.clgrPsView;
      if (!view) return;
      this.close();
      this.side = side;
      this.mode = mode;

      const tip = el('div', 'clgr-ps-tooltip clgr-ps-panel');
      tip.setAttribute('data-clgr-ui', 'true');
      tip.setAttribute('role', 'dialog');
      tip.addEventListener('mouseenter', () => clearTimeout(this.closeTimer));
      tip.addEventListener('mouseleave', () => this.scheduleClose());

      this.element = tip;
      this.doc.body.appendChild(tip);
      this.doc.addEventListener('pointerdown', this.onPointerDown, true);
      this.doc.addEventListener('keydown', this.onKeyDown, true);
      this.doc.defaultView?.addEventListener('scroll', this.position, true);
      this.render(view);
    }

    close() {
      this.dropAllTime();
      clearTimeout(this.openTimer);
      clearTimeout(this.closeTimer);
      this.element?.remove();
      this.element = undefined;
      this.side = undefined;
      this.pinned = false;
      this.renderedKey = undefined;
      this.doc.removeEventListener('pointerdown', this.onPointerDown, true);
      this.doc.removeEventListener('keydown', this.onKeyDown, true);
      this.doc.defaultView?.removeEventListener('scroll', this.position, true);
    }

    update(side) {
      if (!this.element || this.side !== side) return;
      const view = findPillBySide(side, this.doc)?.clgrPsView;
      if (!view) return this.close();
      if (this.mode === 'stats' && JSON.stringify(view) !== this.renderedKey) {
        this.render(view);
      } else {
        this.position();
      }
    }

    scheduleClose() {
      if (this.pinned || this.mode === 'settings') return;
      clearTimeout(this.closeTimer);
      this.closeTimer = setTimeout(() => this.close(), 200);
    }

    render(view) {
      if (!this.element) return;
      this.renderedKey = JSON.stringify(view);
      this.element.replaceChildren(
        ...(this.mode === 'settings' ? this.buildSettingsNodes() : this.buildStatsNodes(view))
      );
      this.position();
    }

    makeRow(label, val) {
      return el('div', 'clgr-ps-row', el('span', 'clgr-ps-muted', label), el('span', 'clgr-ps-value', val));
    }

    makeAccuracyLabel() {
      const hint = 'Accuracy is only available for analyzed games';
      const info = el('span', 'clgr-ps-info', svgIcon(ICON_PATHS.info));
      info.title = hint;
      info.setAttribute('role', 'img');
      info.setAttribute('aria-label', hint);
      return el('span', 'clgr-ps-label', 'Avg. accuracy', info);
    }

    makeActionBtn(label, title, onClick) {
      const btn = el('button', 'clgr-ps-button', label);
      btn.type = 'button';
      btn.title = title;
      btn.addEventListener('click', onClick);
      return btn;
    }

    buildSparklineSvg(sparkline) {
      const pts = Array.isArray(sparkline?.points) ? sparkline.points : [];
      if (pts.length < 2) return null;
      const W = 264;
      const H = 38;
      const padX = 4;
      const padY = 5;
      const minVal = Math.min(...pts);
      const maxVal = Math.max(...pts);
      const span = Math.max(1, maxVal - minVal);
      const stepX = (W - padX * 2) / Math.max(1, pts.length - 1);

      const coords = pts.map((v, i) => {
        const x = Math.round((padX + i * stepX) * 10) / 10;
        const y = Math.round((padY + (1 - (v - minVal) / span) * (H - padY * 2)) * 10) / 10;
        return [x, y];
      });

      const strokeColor = (sparkline.delta ?? 0) >= 0 ? '#81b64c' : '#e05a4f';
      const fillColor = (sparkline.delta ?? 0) >= 0 ? 'rgba(129, 182, 76, 0.16)' : 'rgba(224, 90, 79, 0.16)';

      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      svg.setAttribute('class', 'clgr-ps-sparkline-svg');
      svg.setAttribute('aria-hidden', 'true');

      const areaPts = [
        `${coords[0][0]},${H - 2}`,
        ...coords.map(([x, y]) => `${x},${y}`),
        `${coords[coords.length - 1][0]},${H - 2}`
      ].join(' ');
      const poly = document.createElementNS(SVG_NS, 'polygon');
      poly.setAttribute('points', areaPts);
      poly.setAttribute('fill', fillColor);
      svg.append(poly);

      const line = document.createElementNS(SVG_NS, 'polyline');
      line.setAttribute('points', coords.map(([x, y]) => `${x},${y}`).join(' '));
      line.setAttribute('fill', 'none');
      line.setAttribute('stroke', strokeColor);
      line.setAttribute('stroke-width', '2');
      line.setAttribute('stroke-linecap', 'round');
      line.setAttribute('stroke-linejoin', 'round');
      svg.append(line);

      const lastPt = coords[coords.length - 1];
      const dot = document.createElementNS(SVG_NS, 'circle');
      dot.setAttribute('cx', String(lastPt[0]));
      dot.setAttribute('cy', String(lastPt[1]));
      dot.setAttribute('r', '2.8');
      dot.setAttribute('fill', strokeColor);
      svg.append(dot);

      return svg;
    }

    buildStatsNodes(view) {
      const { stats, settings } = view;
      const order = settings.scoreOrder;

      const settingsBtn = el('button', 'clgr-ps-icon-button', svgIcon(ICON_PATHS.settings));
      settingsBtn.type = 'button';
      settingsBtn.title = 'Settings';
      settingsBtn.setAttribute('aria-label', 'Open player stats settings');
      settingsBtn.addEventListener('click', () => {
        this.dropAllTime();
        this.mode = 'settings';
        this.render(view);
      });

      const profileLink = el('a', 'clgr-ps-icon-button', svgIcon(ICON_PATHS.external));
      profileLink.href = `${MEMBER_BASE_URL}${encodeURIComponent(view.username.toLowerCase())}`;
      profileLink.target = '_blank';
      profileLink.rel = 'noopener noreferrer';
      profileLink.title = 'Open profile in new tab';
      profileLink.setAttribute('aria-label', `Open the profile of ${view.username} in a new tab`);

      const windowSec = el(
        'section',
        'clgr-ps-section',
        el(
          'div',
          'clgr-ps-section-title',
          el('span', undefined, capitalize(settings.timeInterval)),
          el('span', 'clgr-ps-muted', formatCount(stats.games, 'game'))
        )
      );

      if (stats.games > 0) {
        const bar = el('div', 'clgr-ps-bar');
        bar.setAttribute('aria-hidden', 'true');
        for (const item of scoreEntries(stats, 'wdl')) {
          if (!item.value) continue;
          const seg = el('span', `clgr-ps-bar-${item.key}`);
          seg.style.flexGrow = String(item.value);
          bar.append(seg);
        }
        windowSec.append(bar);
      }

      windowSec.append(this.makeRow(formatScoreOrderLabel(order), formatScoreString(stats, order)));
      const accSub =
        stats.games === 0
          ? 'Only analyzed games have accuracy data'
          : stats.analyzedGames === 0
            ? `None of the ${formatCount(stats.games, 'game')} were analyzed`
            : `Based on ${stats.analyzedGames.toLocaleString('en-US')} out of ${stats.games.toLocaleString('en-US')} ${stats.games === 1 ? 'game' : 'games'}`;
      windowSec.append(
        this.makeRow(this.makeAccuracyLabel(), stats.accuracy === undefined ? '–' : `${stats.accuracy}%`),
        el('div', 'clgr-ps-muted clgr-ps-small', accSub)
      );

      const cs = stats.colorSplit;
      if (cs && stats.games >= 2 && (cs.white.games > 0 || cs.black.games > 0)) {
        const fmtPct = (b) =>
          b.games > 0 ? `${Math.round(((b.wins + b.draws * 0.5) / b.games) * 100)}% (${b.games})` : '–';
        windowSec.append(this.makeRow('White / Black', `W ${fmtPct(cs.white)} · B ${fmtPct(cs.black)}`));
      }

      if (stats.games > 0 && Array.isArray(stats.recentForm) && stats.recentForm.length > 0) {
        const formLeft = el('span', 'clgr-ps-muted', 'Recent form');
        if (stats.streak && stats.streak.count >= 2 && stats.streak.type) {
          const stText = `${stats.streak.count}${stats.streak.type === 'win' ? 'W' : 'L'} streak`;
          formLeft.append(
            el('span', `clgr-ps-form-streak is-${stats.streak.type}`, stText)
          );
        }
        const dotsWrap = el('div', 'clgr-ps-form-dots');
        for (const item of stats.recentForm) {
          const code = item.result === 'win' ? 'W' : item.result === 'loss' ? 'L' : 'D';
          const dot = el('span', `clgr-ps-form-dot is-${item.result}`, code);
          const oppPart = item.opponent ? ` vs ${item.opponent}` : '';
          const ratingPart = item.rating !== undefined ? ` (${item.rating})` : '';
          dot.title = `${capitalize(item.result)} · ${capitalize(item.mode || 'chess')}${oppPart}${ratingPart}`;
          dotsWrap.append(dot);
        }
        windowSec.append(el('div', 'clgr-ps-form-row', formLeft, dotsWrap));
      }

      if (stats.sparkline && Array.isArray(stats.sparkline.points) && stats.sparkline.points.length >= 2) {
        const sp = stats.sparkline;
        const delta = Math.round(sp.delta || 0);
        const deltaStr = `${delta > 0 ? '+' : ''}${delta}`;
        const label = sp.kind === 'rating' && sp.mode ? `${capitalize(sp.mode)} rating` : 'Session trend';
        const captionLeft = el('span', 'clgr-ps-muted', label);
        const deltaNode = el(
          'span',
          `clgr-ps-sparkline-delta ${delta >= 0 ? 'clgr-ps-sparkline-delta--pos' : 'clgr-ps-sparkline-delta--neg'}`,
          sp.endRating !== undefined ? `${sp.endRating} (${deltaStr})` : deltaStr
        );
        const sparkWrap = el(
          'div',
          'clgr-ps-sparkline-wrap',
          el('div', 'clgr-ps-row', captionLeft, deltaNode)
        );
        const svgEl = this.buildSparklineSvg(sp);
        if (svgEl) sparkWrap.append(svgEl);
        windowSec.append(sparkWrap);
      }

      const blocks = [
        el('header', 'clgr-ps-header', el('strong', 'clgr-ps-title-text', view.username), profileLink, settingsBtn),
        windowSec
      ];

      if (settings.showH2h !== false && view.me && view.me.toLowerCase() !== view.username.toLowerCase()) {
        const h2hSec = el(
          'section',
          'clgr-ps-section clgr-ps-h2h-sec',
          el(
            'div',
            'clgr-ps-section-title',
            el('span', 'clgr-ps-label', svgIcon(ICON_PATHS.swords, 'clgr-ps-icon clgr-ps-h2h-icon'), 'Head-to-Head'),
            el('span', 'clgr-ps-muted', `${view.me} vs ${view.username}`)
          )
        );
        if (view.h2h && view.h2h.total > 0) {
          const bar = el('div', 'clgr-ps-bar');
          bar.setAttribute('aria-hidden', 'true');
          for (const item of scoreEntries(view.h2h, 'wdl')) {
            if (!item.value) continue;
            const seg = el('span', `clgr-ps-bar-${item.key}`);
            seg.style.flexGrow = String(item.value);
            bar.append(seg);
          }
          h2hSec.append(
            bar,
            this.makeRow(
              `${formatScoreOrderLabel(order)} (${formatCount(view.h2h.total, 'game')})`,
              formatScoreString(view.h2h, order)
            )
          );
          if (Array.isArray(view.h2h.games) && view.h2h.games.length > 0) {
            const list = el('div', 'clgr-ps-h2h-list');
            for (const g of view.h2h.games) {
              const code = g.result === 'win' ? 'W' : g.result === 'loss' ? 'L' : 'D';
              const ageDays = g.endTime ? Math.max(0, Math.floor((Date.now() - g.endTime) / 86400000)) : null;
              const ageText = ageDays === null ? '' : ageDays === 0 ? 'today' : `${formatRelativeAge(ageDays)} ago`;
              const rowContent = [
                el('span', `clgr-ps-h2h-res is-${g.result}`, code),
                el('span', 'clgr-ps-h2h-meta', `${capitalize(g.mode || 'chess')} · ${g.myColor === 'w' ? 'White' : 'Black'}`),
                el('span', 'clgr-ps-muted clgr-ps-small', ageText)
              ];
              if (g.url) {
                const link = el('a', 'clgr-ps-h2h-item', ...rowContent, svgIcon(ICON_PATHS.external, 'clgr-ps-icon clgr-ps-h2h-ext'));
                link.href = g.url;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.title = 'Open Chess.com game in new tab';
                list.append(link);
              } else {
                list.append(el('div', 'clgr-ps-h2h-item', ...rowContent));
              }
            }
            h2hSec.append(list);
          }
        } else {
          h2hSec.append(
            el(
              'div',
              'clgr-ps-muted clgr-ps-small',
              view.h2hLoading ? 'Loading your recent matchups…' : 'No meetings in your last 500 games'
            )
          );
        }
        blocks.push(h2hSec);
      }

      blocks.push(this.ensureLifetimeSection(view));

      const infoSec = el('section', 'clgr-ps-section');
      if (stats.device) {
        const platformLabel = stats.device.platform === 'phone' ? 'Phone' : 'Desktop';
        infoSec.append(
          this.makeRow('Device', el('span', 'clgr-ps-mode', deviceIcon(stats.device.platform), platformLabel)),
          el('div', 'clgr-ps-muted clgr-ps-small clgr-ps-device-details', stats.device.details)
        );
      }
      if (view.age) {
        const joinedDate = new Date(view.age.joined).toLocaleDateString('en-US', { dateStyle: 'medium' });
        const rel = formatRelativeAge(view.age.days);
        const relLabel = view.age.days < 1 ? rel : `${rel} ago`;
        infoSec.append(this.makeRow('Joined', `${joinedDate} · ${relLabel}`));
        if (view.age.level) {
          blocks.splice(
            1,
            0,
            el(
              'div',
              `clgr-ps-callout clgr-ps-callout--${view.age.level}`,
              el('strong', undefined, 'New account'),
              el('span', undefined, `Joined ${relLabel}`)
            )
          );
        }
      }
      if (infoSec.childElementCount > 0) blocks.push(infoSec);
      return blocks;
    }

    buildSkeleton(count) {
      const wrap = el('div', 'clgr-ps-lifetime is-loading');
      for (let i = 0; i < count; i++) wrap.append(el('div', 'clgr-ps-skeleton'));
      wrap.setAttribute('aria-busy', 'true');
      return wrap;
    }

    finishSkeleton(wrap, nodes) {
      wrap.classList.remove('is-loading');
      wrap.removeAttribute('aria-busy');
      wrap.replaceChildren(...nodes);
    }

    ensureLifetimeSection(view) {
      const key = JSON.stringify([
        view.username.toLowerCase(),
        view.settings.gameModes,
        view.settings.scoreOrder
      ]);
      if (this.allTimeCtx?.key !== key) {
        this.dropAllTime();
        const records = this.buildSkeleton(3);
        const accBox = this.buildSkeleton(1);
        accBox.classList.add('clgr-ps-accuracy');
        const section = el(
          'section',
          'clgr-ps-section',
          el('div', 'clgr-ps-section-title', el('span', undefined, 'All time')),
          records,
          accBox
        );
        let alive = true;
        const loader = this.deps.allTimeAccuracy(view.username);
        const syncAcc = () => {
          if (!alive) return;
          this.renderAllTimeAcc(accBox, loader);
          this.position();
        };
        const unsub = loader.subscribe(syncAcc);
        loader.ready.then(syncAcc);
        this.allTimeCtx = {
          key,
          section,
          records,
          request: 0,
          cleanup: () => {
            alive = false;
            unsub();
          }
        };
      }

      const ctx = this.allTimeCtx;
      const reqId = ++ctx.request;
      const order = view.settings.scoreOrder;
      this.deps
        .lifetime(view.username)
        .then((data) => {
          if (reqId !== ctx.request) return;
          const activeModes = view.settings.gameModes.filter((m) => data[m]);
          const totals = { wins: 0, losses: 0, draws: 0 };
          const rows = activeModes.map((m) => {
            const d = data[m];
            totals.wins += d.wins;
            totals.losses += d.losses;
            totals.draws += d.draws;
            const labelCol = el('span', 'clgr-ps-mode-name', capitalize(m));
            if (d.rating) {
              const rEl = el(
                'span',
                'clgr-ps-rating clgr-ps-small',
                d.peak ? `${d.rating} · peak ${d.peak.rating}` : String(d.rating)
              );
              if (d.peak?.date) {
                rEl.title = `Peak on ${new Date(d.peak.date).toLocaleDateString('en-US', { dateStyle: 'medium' })}`;
              }
              labelCol.append(rEl);
            }
            return this.makeRow(
              el(
                'span',
                'clgr-ps-mode-label',
                svgIcon(MODE_ICON_PATHS[m], `clgr-ps-mode-icon clgr-ps-mode-icon--${m}`),
                labelCol
              ),
              formatScoreString(d, order)
            );
          });
          if (activeModes.length > 1) {
            rows.push(
              this.makeRow(el('strong', undefined, 'Total'), el('strong', undefined, formatScoreString(totals, order)))
            );
          }
          this.finishSkeleton(
            ctx.records,
            rows.length ? rows : [el('div', 'clgr-ps-muted', 'No rated games')]
          );
        })
        .catch(() => {
          if (reqId === ctx.request && ctx.records.matches('.is-loading')) {
            this.finishSkeleton(ctx.records, [el('div', 'clgr-ps-muted', 'Could not load all-time stats')]);
          }
        })
        .finally(() => this.position());

      return ctx.section;
    }

    renderAllTimeAcc(accBox, loaderHandle) {
      const st = loaderHandle.state();
      const activeProgress = st.status === 'loading' || st.status === 'stopped';
      if (activeProgress && accBox.dataset.status === st.status) {
        this.updateAccProgress(accBox, st);
        return;
      }
      accBox.dataset.status = st.status;
      this.finishSkeleton(accBox, this.buildAccStateNodes(st, loaderHandle));
      if (activeProgress) this.updateAccProgress(accBox, st);
    }

    buildAccStateNodes(st, loaderHandle) {
      const valText = st.accuracy === undefined ? '–' : `${st.accuracy}%`;
      if (st.status === 'done') {
        const sub = st.games
          ? st.analyzed
            ? st.sampledLastTenPercent
              ? `Based on ${st.analyzed.toLocaleString('en-US')} analyzed in last 10% (${st.games.toLocaleString('en-US')} games)`
              : `Based on ${st.analyzed.toLocaleString('en-US')} out of ${st.games.toLocaleString('en-US')} ${st.games === 1 ? 'game' : 'games'}`
            : st.sampledLastTenPercent
              ? `None of the last 10% (${formatCount(st.games, 'game')}) were analyzed`
              : `None of the ${formatCount(st.games, 'game')} were analyzed`
          : 'No rated games';
        const footer = el('div', 'clgr-ps-row clgr-ps-row--footer');
        const showDefault = () => {
          footer.replaceChildren(
            el('div', 'clgr-ps-muted clgr-ps-small', sub),
            this.makeActionBtn('Update', 'Analyze recent games & refresh accuracy', () =>
              loaderHandle.reload()
            )
          );
        };
        const showConfirm = () => {
          footer.replaceChildren(
            el('div', 'clgr-ps-muted clgr-ps-small', `This can take a while to load all ${formatCount(st.loaded, 'game')}`),
            el(
              'div',
              'clgr-ps-actions',
              this.makeActionBtn('Cancel', 'Keep the current result', showDefault),
              this.makeActionBtn('OK', 'Load all games again', () => loaderHandle.reload())
            )
          );
        };
        showDefault();
        return [this.makeRow(this.makeAccuracyLabel(), st.games ? valText : '–'), footer];
      }

      if (st.status === 'idle') {
        return [this.makeRow(this.makeAccuracyLabel(), this.makeActionBtn('Load', 'Load the all-time accuracy', () => loaderHandle.start()))];
      }

      if (st.status === 'failed') {
        const countStr = st.total
          ? `${st.loaded.toLocaleString('en-US')} of ${st.total.toLocaleString('en-US')} games`
          : formatCount(st.loaded, 'game');
        return [
          this.makeRow(this.makeAccuracyLabel(), this.makeActionBtn('Retry', 'Try again', () => loaderHandle.start())),
          el('div', 'clgr-ps-muted clgr-ps-small', `Stopped after ${countStr}: chess.com sent something unexpected`)
        ];
      }

      const progress = el('div', 'clgr-ps-progress', el('span', 'clgr-ps-progress-fill'));
      progress.setAttribute('role', 'progressbar');
      progress.setAttribute('aria-valuemin', '0');
      progress.setAttribute('aria-valuemax', '100');
      return [
        this.makeRow(this.makeAccuracyLabel(), el('span', 'clgr-ps-acc-value')),
        progress,
        el(
          'div',
          'clgr-ps-row',
          el('div', 'clgr-ps-muted clgr-ps-small clgr-ps-acc-note'),
          st.status === 'loading'
            ? this.makeActionBtn('Stop', 'Stop loading', () => loaderHandle.stop())
            : this.makeActionBtn('Resume', 'Continue where it stopped', () => loaderHandle.start())
        )
      ];
    }

    updateAccProgress(accBox, st) {
      const valEl = accBox.querySelector('.clgr-ps-acc-value');
      const bar = accBox.querySelector('.clgr-ps-progress');
      const fill = accBox.querySelector('.clgr-ps-progress-fill');
      const note = accBox.querySelector('.clgr-ps-acc-note');
      if (!valEl || !bar || !fill || !note) return;

      valEl.textContent = st.accuracy === undefined ? '–' : `${st.accuracy}%`;
      if (st.total) {
        const pct = Math.min(99, (st.loaded / st.total) * 100);
        bar.classList.remove('is-indeterminate');
        fill.style.width = `${pct}%`;
        bar.setAttribute('aria-valuenow', String(Math.round(pct)));
      } else {
        bar.classList.toggle('is-indeterminate', st.status === 'loading');
        fill.style.width = '';
        bar.removeAttribute('aria-valuenow');
      }

      const countStr = st.total
        ? `${st.loaded.toLocaleString('en-US')} of ${st.total.toLocaleString('en-US')} games`
        : formatCount(st.loaded, 'game');
      note.textContent =
        st.status === 'stopped'
          ? `Stopped at ${countStr}`
          : st.retrying
            ? `chess.com isn't answering, trying again… (${countStr})`
            : `Loading ${countStr}…`;
    }

    dropAllTime() {
      this.allTimeCtx?.cleanup();
      this.allTimeCtx = undefined;
    }

    buildSettingsNodes() {
      const backBtn = el('button', 'clgr-ps-icon-button', svgIcon(ICON_PATHS.back));
      backBtn.type = 'button';
      backBtn.title = 'Back';
      backBtn.setAttribute('aria-label', 'Back to stats');
      backBtn.addEventListener('click', () => {
        this.mode = 'stats';
        const view = this.side && findPillBySide(this.side, this.doc)?.clgrPsView;
        if (view) this.render(view);
      });
      return [
        el('header', 'clgr-ps-header', backBtn, el('strong', 'clgr-ps-title-text', 'Player Stats Settings')),
        buildInlineSettingsForm(this.deps.settings(), (next) => this.deps.saveSettings(next))
      ];
    }
  }

  /* -------------------- Main Controller -------------------- */

  class PlayerStatsController {
    constructor(settings, doc = document) {
      this.settings = settings;
      this.doc = doc;
      this.gamesCache = new Map();
      this.joinDates = new Map();
      this.lifetimeCache = new Map();
      this.recordedTotals = new Map();
      this.accuracyLoaders = new Map();
      this.deltas = new Map();
      this.loggedInUser = '';
      this.myArchivePromise = null;
      this.myArchiveGames = [];
      this.myArchiveFetchedAt = 0;
      this.myArchiveFailed = false;
      this.myArchiveUser = '';
      this.h2hSavedSig = new Map();
      this.renderedPills = {};
      this.gameOverKey = undefined;
      this.handledGames = new Set();
      this.observer = undefined;
      this.scanTimer = undefined;
      this.timers = new Set();
      this.stopped = false;
      this.lastPathname = typeof window !== 'undefined' ? window.location.pathname : '';
      this.urlWatchTimer = undefined;

      this.tooltip = new PlayerStatsTooltip(
        {
          lifetime: (user) => this.getLifetime(user),
          allTimeAccuracy: (user) => this.getAllTimeAccuracy(user),
          settings: () => this.settings,
          saveSettings: (next) => {
            void saveSettingsToStorage(next);
          }
        },
        doc
      );

      this.onRelayout = () => this.scheduleScan();
    }

    start() {
      this.observer = new MutationObserver((mutations) => {
        const isOwnNode = (n) =>
          Boolean(n && n.nodeType === 1 && (n.getAttribute?.('data-clgr-ui') === 'true' || n.closest?.('[data-clgr-ui="true"]')));
        const touchedOwnOnly =
          mutations.length > 0 &&
          mutations.every((m) => {
            if (isOwnNode(m.target)) return true;
            if (m.type === 'childList') {
              const nodes = [...Array.from(m.addedNodes), ...Array.from(m.removedNodes)];
              if (nodes.length > 0 && nodes.every(isOwnNode)) return true;
            }
            return false;
          });
        if (touchedOwnOnly) return;

        if (SIDES.some((side) => this.renderedPills[side] && !this.renderedPills[side].isConnected)) {
          this.scan();
        } else {
          this.scheduleScan();
        }
      });

      this.observer.observe(this.doc.body, {
        childList: true,
        subtree: true,
        characterData: true
      });
      this.doc.fonts?.addEventListener('loadingdone', this.onRelayout);
      this.doc.defaultView?.addEventListener('resize', this.onRelayout);

      this.urlWatchTimer = setInterval(() => {
        if (this.stopped) return;
        const curPath = this.doc.location?.pathname || '';
        if (curPath !== this.lastPathname) {
          this.lastPathname = curPath;
          this.scan();
        }
      }, 900);

      this.scan();
    }

    stop() {
      this.stopped = true;
      this.observer?.disconnect();
      this.doc.fonts?.removeEventListener('loadingdone', this.onRelayout);
      this.doc.defaultView?.removeEventListener('resize', this.onRelayout);
      clearTimeout(this.scanTimer);
      clearInterval(this.urlWatchTimer);
      for (const id of this.timers) clearTimeout(id);
      this.timers.clear();
      for (const loader of this.accuracyLoaders.values()) loader.stop();
      this.tooltip.close();
      for (const side of SIDES) {
        removePillBySide(side, this.doc);
        delete this.renderedPills[side];
      }
    }

    updateSettings(nextSettings) {
      this.settings = nextSettings;
      this.scan();
    }

    scheduleScan() {
      if (this.stopped || this.scanTimer) return;
      this.scanTimer = setTimeout(() => {
        this.scanTimer = undefined;
        this.scan();
      }, 250);
    }

    scan() {
      if (this.stopped) return;
      if (!isSupportedPlayerStatsPath(this.doc.location?.pathname || '') || !this.settings.enabled) {
        for (const side of SIDES) {
          removePillBySide(side, this.doc);
          delete this.renderedPills[side];
        }
        return;
      }
      for (const side of SIDES) {
        this.renderSide(side);
      }
      this.detectGameEnd();
    }

    renderSide(side) {
      const username = findSideUsernameText(side, this.doc);
      const mountTarget = findSideMountTarget(side, this.doc);
      if (!username || !mountTarget) return;
      if (mountTarget.closest?.('[data-clgr-ui="true"]')) return;

      const s = this.settings;
      const me = this.resolveLoggedInUser();
      const isSelf = me
        ? username.toLowerCase() === me.toLowerCase()
        : side === 'bottom' && !/^\/(watch|tv|events)(\/|$)/i.test(this.doc.location?.pathname || '');
      if (!s.enabled || (s.hideOwnStats && isSelf)) {
        removePillBySide(side, this.doc);
        delete this.renderedPills[side];
        this.tooltip.update(side);
        return;
      }

      const windowGames = this.getWindowGames(username);
      if (!windowGames) {
        const existing = this.renderedPills[side];
        if (existing && existing.dataset.user !== username) {
          existing.remove();
          delete this.renderedPills[side];
          this.tooltip.update(side);
        }
        return;
      }

      const lower = username.toLowerCase();
      const stats = aggregateWindowStats(windowGames, username, s.gameModes);
      const delta = this.deltas.get(lower);
      const joined = this.getJoinDate(username);
      const h2hState =
        s.showH2h !== false && me && me.toLowerCase() !== lower
          ? this.getHeadToHead(username, me)
          : { h2h: null, loading: false };

      const pill = mountOrUpdatePill(side, mountTarget, {
        username,
        me: me || '',
        h2h: h2hState.h2h,
        h2hLoading: h2hState.loading,
        stats,
        settings: {
          showAccuracy: s.showAccuracy,
          showDevice: s.showDevice,
          colorHighlighting: s.colorHighlighting,
          showStreak: s.showStreak,
          showH2h: s.showH2h,
          timeInterval: s.timeInterval,
          showAccountAge: s.showAccountAge,
          scoreOrder: s.scoreOrder,
          gameModes: s.gameModes,
          pillSize: s.pillSize,
          statsStyle: s.statsStyle
        },
        age: joined ? { ...computeAccountAge(joined), joined } : undefined,
        delta: delta && Date.now() - delta.since < DELTA_DISPLAY_MS ? delta : undefined
      });

      this.renderedPills[side] = pill;
      alignPillSubpixel(pill, findSideUsernameNode(side, this.doc));
      this.tooltip.bind(pill);
      this.tooltip.update(side);
    }

    setLoggedInUser(name) {
      const cleaned = String(name || '').trim();
      if (cleaned === this.loggedInUser) return;
      this.loggedInUser = cleaned;
      if (this.myArchiveUser && this.myArchiveUser.toLowerCase() !== cleaned.toLowerCase()) {
        this.myArchiveGames = [];
        this.myArchiveFetchedAt = 0;
        this.myArchiveFailed = false;
        this.myArchivePromise = null;
        this.myArchiveUser = '';
      }
      this.scheduleScan();
    }

    resolveLoggedInUser() {
      if (this.loggedInUser && !/^Guest\d+/i.test(this.loggedInUser)) {
        return this.loggedInUser;
      }
      const domName = (
        this.doc.documentElement?.getAttribute('data-username') ||
        this.doc.querySelector('#notifications-request[data-username]')?.getAttribute('data-username') ||
        this.doc.querySelector('.nav-user-popover-username')?.textContent ||
        ''
      ).trim();
      if (domName && !/^Guest\d+/i.test(domName)) {
        return domName;
      }
      const curPath = this.doc.location?.pathname || '';
      if (/^\/play\/online(\/|$)/i.test(curPath)) {
        const bottomName = findSideUsernameText('bottom', this.doc);
        if (bottomName && !/^Guest\d+/i.test(bottomName)) {
          return bottomName;
        }
      }
      return '';
    }

    ensureMyRecentArchive(me) {
      const lowerMe = String(me || '').trim().toLowerCase();
      if (!lowerMe) return false;
      const fresh =
        this.myArchiveUser === lowerMe &&
        this.myArchiveFetchedAt > 0 &&
        !this.myArchiveFailed &&
        Date.now() - this.myArchiveFetchedAt < MY_ARCHIVE_TTL_MS;
      if (fresh) return false;
      if (this.myArchivePromise) return true;
      if (this.myArchiveUser === lowerMe && this.myArchiveFailed && Date.now() - this.myArchiveFetchedAt < 30000) {
        return false;
      }

      this.myArchiveUser = lowerMe;
      this.myArchiveFailed = false;
      this.myArchivePromise = fetchPlayerUuid(me)
        .then((uuid) => fetchGamesPage(me, uuid, 1, 500))
        .then((res) => {
          this.myArchiveGames = Array.isArray(res?.games) ? res.games : [];
          this.myArchiveFailed = false;
          this.myArchiveFetchedAt = Date.now();
        })
        .catch((err) => {
          console.debug(`[CLGR Player Stats] Could not load H2H archive for ${me}`, err);
          this.myArchiveFailed = true;
          this.myArchiveFetchedAt = Date.now();
        })
        .finally(() => {
          this.myArchivePromise = null;
          this.scheduleScan();
        });
      return true;
    }

    getHeadToHead(opponentUsername, meOverride = '') {
      const me = meOverride || this.resolveLoggedInUser();
      const oppLower = String(opponentUsername || '').trim().toLowerCase();
      const meLower = String(me || '').trim().toLowerCase();
      if (!meLower || !oppLower || meLower === oppLower) {
        return { h2h: null, loading: false };
      }

      const loading = this.ensureMyRecentArchive(me);
      const combined = [...this.myArchiveGames];
      for (const [k, entry] of this.gamesCache.entries()) {
        if (!entry?.games) continue;
        if (k.startsWith(`${oppLower}|`) || k.startsWith(`${meLower}|`)) {
          combined.push(...entry.games);
        }
      }

      const h2h = computeHeadToHead(combined, me, opponentUsername);
      if (h2h.total > 0) {
        const sig = `${h2h.wins}-${h2h.losses}-${h2h.draws}`;
        if (this.h2hSavedSig.get(oppLower) !== sig) {
          this.h2hSavedSig.set(oppLower, sig);
          void writeLruStorageEntry(
            H2H_STORAGE_KEY,
            `${meLower}|${oppLower}`,
            { wins: h2h.wins, losses: h2h.losses, draws: h2h.draws, total: h2h.total, updatedAt: Date.now() },
            150
          );
        }
      }
      return { h2h, loading: loading && h2h.total === 0 };
    }

    cacheKey(username) {
      return `${username.toLowerCase()}|${this.settings.timeInterval}`;
    }

    getWindowGames(username) {
      const key = this.cacheKey(username);
      const entry = this.gamesCache.get(key);
      if (!entry || Date.now() - entry.fetchedAt > CACHE_TTL_MS) {
        this.loadWindowGames(username);
      }
      return entry?.games;
    }

    loadWindowGames(username) {
      const key = this.cacheKey(username);
      const sinceMs = Date.now() - (TIME_INTERVALS[this.settings.timeInterval] || 12) * 3600000;
      const entry = {
        fetchedAt: Date.now(),
        games: this.gamesCache.get(key)?.games
      };
      this.gamesCache.set(key, entry);
      fetchWindowGames(username, sinceMs)
        .then((games) => {
          entry.games = games;
        })
        .catch((err) => {
          console.debug(`[CLGR Player Stats] Could not load games for ${username}`, err);
          if (!entry.games) {
            entry.fetchedAt = Date.now() - CACHE_TTL_MS + 15000;
          }
        })
        .finally(() => this.scheduleScan());
    }

    getJoinDate(username) {
      const lower = username.toLowerCase();
      if (!this.joinDates.has(lower)) {
        this.joinDates.set(lower, null);
        fetchPlayerJoinDate(username)
          .then((joinedMs) => {
            this.joinDates.set(lower, joinedMs);
            this.scheduleScan();
          })
          .catch((err) => {
            console.debug(`[CLGR Player Stats] Could not load join date for ${username}`, err);
            this.later(() => {
              if (this.joinDates.get(lower) === null) {
                this.joinDates.delete(lower);
                this.scheduleScan();
              }
            }, 15000);
          });
      }
      return this.joinDates.get(lower) ?? undefined;
    }

    getAllTimeAccuracy(username) {
      const lower = username.toLowerCase();
      let loader = this.accuracyLoaders.get(lower);
      if (!loader) {
        loader = new AllTimeAccuracyLoader(username);
        this.accuracyLoaders.set(lower, loader);
      }
      const recTotal = this.recordedTotals.get(lower);
      if (recTotal) loader.knownTotal = recTotal;
      return {
        ready: loader.whenReady(),
        start: () => loader.start(),
        stop: () => loader.stop(),
        reload: () => loader.reload(),
        subscribe: (fn) => loader.subscribe(fn),
        state: () => {
          let sum = 0;
          let analyzed = 0;
          let games = 0;
          for (const mode of this.settings.gameModes) {
            const bucket = loader.result.modes[mode];
            sum += bucket?.sum ?? 0;
            analyzed += bucket?.analyzed ?? 0;
            games += bucket?.games ?? 0;
          }
          const recTotal = this.recordedTotals.get(lower);
          const knownTotal = recTotal !== undefined && recTotal >= loader.loaded ? recTotal : undefined;
          return {
            status: loader.status,
            retrying: loader.retrying,
            loaded: loader.loaded,
            total: loader.total ?? knownTotal,
            accuracy: analyzed ? Math.round(sum / analyzed) : undefined,
            analyzed,
            games,
            sampledLastTenPercent: Boolean(loader.result.sampledLastTenPercent)
          };
        }
      };
    }

    getLifetime(username) {
      const lower = username.toLowerCase();
      let promise = this.lifetimeCache.get(lower);
      if (!promise) {
        promise = fetchLifetimeStats(username);
        promise
          .then((data) => {
            let total = 0;
            for (const modeData of Object.values(data)) {
              total += modeData.wins + modeData.losses + modeData.draws;
            }
            if (total > 0) this.recordedTotals.set(lower, total);
          })
          .catch(() => this.lifetimeCache.delete(lower));
        this.lifetimeCache.set(lower, promise);
      }
      return promise;
    }

    detectGameEnd() {
      const modal = this.doc.querySelector(
        '.game-over-modal-shell-container, .game-over-modal-content, .game-over-header-component'
      );
      if (!modal) {
        this.gameOverKey = undefined;
        return;
      }
      const modalHrefId = modal
        .querySelector('a[href*="/game/"]')
        ?.getAttribute('href')
        ?.match(/\/game\/(?:live\/)?(\d+)/)?.[1];
      const pathId = this.doc.location?.pathname?.match(/\/game\/(?:live\/|daily\/)?(\d+)/)?.[1];
      const gameId = modalHrefId ?? pathId;
      const key = gameId ?? this.doc.location?.pathname;

      if (this.gameOverKey === key || (gameId && this.handledGames.has(gameId))) return;
      this.gameOverKey = key;
      if (gameId) this.handledGames.add(gameId);
      if (this.doc.location?.pathname?.includes('/daily/')) return;

      for (const side of SIDES) {
        const username = findSideUsernameText(side, this.doc);
        if (!username) continue;
        const cachedGames = this.gamesCache.get(this.cacheKey(username))?.games;
        if (!(gameId && cachedGames?.some((g) => String(g.id) === String(gameId)))) {
          this.refreshAfterGame(username, gameId);
        }
      }
    }

    refreshAfterGame(username, gameId, attempt = 0) {
      const retry = () => {
        if (gameId && attempt + 1 < POST_GAME_RETRY_DELAYS.length) {
          this.refreshAfterGame(username, gameId, attempt + 1);
        }
      };
      this.later(() => {
        fetchLatestGames(username)
          .then((latest) => {
            const entry = this.gamesCache.get(this.cacheKey(username));
            if (!entry?.games) {
              this.loadWindowGames(username);
              return;
            }
            const sinceMs = Date.now() - (TIME_INTERVALS[this.settings.timeInterval] || 12) * 3600000;
            const seen = new Set(entry.games.map((g) => g.id));
            const added = latest.filter((g) => g.endTime >= sinceMs && !seen.has(g.id));
            if (added.length) {
              entry.games = [...added, ...entry.games].sort((a, b) => b.endTime - a.endTime);
              if (this.myArchiveUser && username.toLowerCase() === this.myArchiveUser) {
                const seenMy = new Set(this.myArchiveGames.map((g) => g.id));
                const addedMy = latest.filter((g) => g && !seenMy.has(g.id));
                if (addedMy.length) {
                  this.myArchiveGames = [...addedMy, ...this.myArchiveGames]
                    .sort((a, b) => b.endTime - a.endTime)
                    .slice(0, 520);
                }
              }
            }
            const match = gameId ? latest.find((g) => String(g.id) === String(gameId)) : added[0];
            if (!match) return retry();
            if (added.includes(match)) {
              this.lifetimeCache.delete(username.toLowerCase());
              if (Date.now() - match.endTime < 600000) {
                this.showDelta(username, match);
              }
              this.scheduleScan();
            }
          })
          .catch(() => retry());
      }, POST_GAME_RETRY_DELAYS[attempt]);
    }

    showDelta(username, game) {
      const lower = username.toLowerCase();
      const side =
        game.white.username.toLowerCase() === lower
          ? game.white
          : game.black.username.toLowerCase() === lower
            ? game.black
            : null;
      if (side?.result && game.mode && this.settings.gameModes.includes(game.mode)) {
        this.deltas.set(lower, { result: side.result, since: Date.now() });
        this.later(() => this.scan(), DELTA_DISPLAY_MS + 50);
      }
    }

    later(fn, delayMs) {
      if (this.stopped) return;
      const timerId = setTimeout(() => {
        this.timers.delete(timerId);
        fn();
      }, delayMs);
      this.timers.add(timerId);
    }
  }

  /* -------------------- Bootstrap & Clean Lifecycle -------------------- */

  if (typeof window !== 'undefined' && typeof document !== 'undefined' && document.body && window.top === window.self) {
    if (
      window.__CLGR_PLAYER_STATS_INSTANCE__ &&
      typeof window.__CLGR_PLAYER_STATS_INSTANCE__.destroy === 'function'
    ) {
      try {
        window.__CLGR_PLAYER_STATS_INSTANCE__.destroy();
      } catch {}
    }

    let controller = null;
    let onStorageChanged = null;
    let destroyed = false;

    readSettingsFromStorage().then(async (settings) => {
      if (destroyed) return;
      controller = new PlayerStatsController(settings, document);
      try {
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
          const userRes = await chrome.storage.local.get(['clgrLoggedInUser']);
          if (destroyed) return;
          if (userRes?.clgrLoggedInUser) {
            controller.setLoggedInUser(userRes.clgrLoggedInUser);
          }
        }
      } catch {}
      if (destroyed) return;
      controller.start();

      onStorageChanged = (changes, area) => {
        if (area !== 'local') return;
        if (changes[SETTINGS_STORAGE_KEY] || changes.reviewSettings) {
          readSettingsFromStorage().then((next) => {
            controller?.updateSettings(next);
          });
        }
        if (changes.clgrLoggedInUser) {
          controller?.setLoggedInUser(changes.clgrLoggedInUser.newValue || '');
        }
      };

      if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
        chrome.storage.onChanged.addListener(onStorageChanged);
      }
    });

    window.__CLGR_PLAYER_STATS_INSTANCE__ = {
      destroy() {
        destroyed = true;
        try {
          if (onStorageChanged && typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
            chrome.storage.onChanged.removeListener(onStorageChanged);
          }
        } catch {}
        controller?.stop();
        controller = null;
      }
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      GAME_MODES,
      TIME_INTERVALS,
      DEFAULT_SETTINGS,
      normalizePlayerStatsSettings,
      isSupportedPlayerStatsPath,
      normalizeResult,
      normalizeTimeClass,
      hydrateGameEntry,
      computeFormAndStreak,
      computeHeadToHead,
      parseClientDevice,
      aggregateWindowStats,
      computeSampleAccuracy,
      AllTimeAccuracyLoader,
      computeAccountAge,
      formatRelativeAge
    };
  }
})();
