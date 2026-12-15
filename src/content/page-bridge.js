/**
 * Read-Only MAIN World Bridge for Chess.com Local Game Review (v2.2.0).
 * Reads finished game PGN, TCN move list, headers, orientation, live FEN,
 * spectator/player status (`playingAs`, `gameMode`, `loggedInUser`),
 * and Chess.com's exact themeAssets directly from `<wc-chess-board>.game` and `:root`.
 * Uses visibility-gated adaptive scheduling and diff deduplication to minimize idle overhead.
 * Never loads or runs any analysis engine in Chess.com's page context.
 */
(function () {
  if (window.__CLGR_BRIDGE_INSTANCE__ && typeof window.__CLGR_BRIDGE_INSTANCE__.destroy === 'function') {
    try {
      window.__CLGR_BRIDGE_INSTANCE__.destroy();
    } catch {}
  }

  const PIECE_CODES = ['wp', 'wn', 'wb', 'wr', 'wq', 'wk', 'bp', 'bn', 'bb', 'br', 'bq', 'bk'];
  const SOUND_CODES = [
    'move-self',
    'move-opponent',
    'capture',
    'castle',
    'move-check',
    'promote',
    'game-start',
    'game-end',
    'illegal',
    'notify',
    'tenseconds',
    'premove'
  ];

  function extractUrl(val) {
    if (!val || val === 'none') return null;
    const s = String(val).trim();
    const m = s.match(/url\(["']?([^"')]+)["']?\)/i);
    if (m) return m[1].trim() || null;
    if (/^https?:\/\//i.test(s)) return s;
    return null;
  }

  function findChessComBoardAndGame() {
    const candidates = Array.from(
      document.querySelectorAll(
        'wc-chess-board, chess-board, #board-single, #board-layout-chessboard, [id^="board-"], .board'
      )
    );
    // Sort largest visible board first so thumbnail mini-boards on /watch or /events never win
    candidates.sort((a, b) => {
      const ra = a.getBoundingClientRect?.() || { width: 0, height: 0 };
      const rb = b.getBoundingClientRect?.() || { width: 0, height: 0 };
      return rb.width * rb.height - ra.width * ra.height;
    });

    for (const el of candidates) {
      if (el && el.game && typeof el.game === 'object') {
        return { boardEl: el, game: el.game };
      }
    }
    if (window.chessboard && window.chessboard.game) {
      return { boardEl: candidates[0] || null, game: window.chessboard.game };
    }
    const allEls = Array.from(document.querySelectorAll('wc-chess-board, chess-board, [class*="board"]'));
    for (const el of allEls) {
      if (
        el &&
        el.game &&
        typeof el.game === 'object' &&
        (typeof el.game.getPGN === 'function' || typeof el.game.getFEN === 'function')
      ) {
        return { boardEl: el, game: el.game };
      }
    }
    return { boardEl: candidates[0] || null, game: null };
  }

  function normalizeResultToken(val) {
    if (!val) return null;
    const s = String(val).trim();
    if (s === '1-0' || s === '0-1' || s === '1/2-1/2') return s;
    if (s === '½-½' || s === '0.5-0.5') return '1/2-1/2';
    return null;
  }

  function detectLoggedInChessComUser() {
    try {
      const candidates = [
        window.context?.user?.username,
        window.chesscom?.user?.username,
        window.chesscom?.context?.user?.username,
        window.chesscom?.features?.username,
        window.chesscom?.navigation?.user?.username,
        window.ChessCom?.user?.username,
        window.__CHESSCOM__?.user?.username,
        window.__INITIAL_STATE__?.user?.username,
        window.__NUXT__?.state?.user?.username,
        window.user?.username,
        window.app?.user?.username,
        document.querySelector('meta[name="username"]')?.getAttribute('content')
      ];
      for (const c of candidates) {
        if (typeof c === 'string' && c.trim()) return c.trim();
      }

      const domUserEl = document.querySelector(
        '[data-user-activity-key][data-username], #notifications-request[data-username], #sb [data-username], #sb a.nav-link-component[href*="/member/"], #sb a[href*="chess.com/member/"], .nav-menu-area a[href*="/member/"], a[data-nav-link="profile"][href*="/member/"], [data-test-element="sidebar-profile-link"][href*="/member/"], a[data-test-element="user-profile-link"][href*="/member/"], .nav-action-user a[href*="/member/"], .nav-user-popover a[href*="/member/"], [data-test-element="user-popover-username"], .nav-user-component [data-username], header a[href*="/member/"]'
      );
      if (domUserEl) {
        const attrName = domUserEl.getAttribute('data-username');
        if (attrName && attrName.trim()) return attrName.trim();
        const href = domUserEl.getAttribute('href') || '';
        const m = href.match(/\/member\/([^/?#]+)/i);
        if (m && m[1]) return decodeURIComponent(m[1]).trim();
        if (domUserEl.getAttribute('data-test-element') === 'user-popover-username') {
          const textName = (domUserEl.textContent || '').trim();
          if (textName) return textName;
        }
      }
    } catch {}
    return null;
  }

  function readMainWorldTheme(game) {
    const theme = {
      boardStyle: null,
      pieceStyle: null,
      soundTheme: null,
      boardImageUrl: null,
      coordLightColor: null,
      coordDarkColor: null,
      highlightColor: null,
      pageBgColor: null,
      pageBgImage: null,
      pieceUrls: {},
      soundUrls: {}
    };

    try {
      const opts = typeof game?.getOptions === 'function' ? game.getOptions() : null;
      if (opts && typeof opts === 'object') {
        if (opts.boardStyle) theme.boardStyle = String(opts.boardStyle).toLowerCase();
        if (opts.pieceStyle) theme.pieceStyle = String(opts.pieceStyle).toLowerCase();
        if (opts.soundTheme) theme.soundTheme = String(opts.soundTheme).toLowerCase();

        const ta = opts.themeAssets;
        if (ta && typeof ta === 'object') {
          const bg = extractUrl(ta.board?.assets?.background);
          if (bg) theme.boardImageUrl = bg;
          if (ta.board?.config?.highlightSquareHex) {
            theme.highlightColor = ta.board.config.highlightSquareHex;
          }
          if (ta.board?.config?.darkSquareCoordinateHex) {
            theme.coordLightColor = ta.board.config.darkSquareCoordinateHex;
          }
          if (ta.board?.config?.lightSquareCoordinateHex) {
            theme.coordDarkColor = ta.board.config.lightSquareCoordinateHex;
          }
          if (ta.pieces?.assets && typeof ta.pieces.assets === 'object') {
            for (const code of PIECE_CODES) {
              const pUrl = extractUrl(ta.pieces.assets[code]);
              if (pUrl) {
                const key = code[0] === 'w' ? code[1].toUpperCase() : code[1].toLowerCase();
                theme.pieceUrls[key] = pUrl;
              }
            }
          }
          if (ta.sound?.assets && typeof ta.sound.assets === 'object') {
            const soundKeyMap = {
              moveSelf: 'move-self',
              moveOpponent: 'move-opponent',
              capture: 'capture',
              castle: 'castle',
              moveCheck: 'move-check',
              promote: 'promote',
              gameStart: 'game-start',
              gameEnd: 'game-end',
              illegal: 'illegal',
              notify: 'notify',
              tenSeconds: 'tenseconds',
              premove: 'premove'
            };
            for (const [camel, dash] of Object.entries(soundKeyMap)) {
              const entry = ta.sound.assets[camel];
              const sUrl = extractUrl(entry?.mp3 || entry?.ogg || entry?.webm || entry?.wav);
              if (sUrl) theme.soundUrls[dash] = sUrl;
            }
          }
        }
      }
    } catch {}

    try {
      const cs = window.getComputedStyle(document.documentElement);
      if (cs) {
        const nightActive = document.documentElement?.getAttribute?.('data-clgr-night') === 'true';
        const bUrl = !nightActive && extractUrl(cs.getPropertyValue('--theme-board-style-image'));
        if (bUrl && !theme.boardImageUrl) theme.boardImageUrl = bUrl;

        const cLight = (cs.getPropertyValue('--theme-board-style-coordinate-color-light') || '').trim();
        if (!nightActive && cLight && !theme.coordLightColor) theme.coordLightColor = cLight;

        const cDark = (cs.getPropertyValue('--theme-board-style-coordinate-color-dark') || '').trim();
        if (!nightActive && cDark && !theme.coordDarkColor) theme.coordDarkColor = cDark;

        const hl = (cs.getPropertyValue('--theme-board-style-highlight-color') || '').trim();
        if (!nightActive && hl && !theme.highlightColor) theme.highlightColor = hl;

        const bgCol = (cs.getPropertyValue('--theme-background-color') || '').trim();
        if (bgCol) theme.pageBgColor = bgCol;

        const bgImg = extractUrl(cs.getPropertyValue('--theme-background-image'));
        if (bgImg) theme.pageBgImage = bgImg;

        for (const code of PIECE_CODES) {
          const pUrl = extractUrl(cs.getPropertyValue(`--theme-piece-set-${code}`));
          if (pUrl && !/^data:/i.test(pUrl)) {
            const key = code[0] === 'w' ? code[1].toUpperCase() : code[1].toLowerCase();
            if (!theme.pieceUrls[key]) theme.pieceUrls[key] = pUrl;
          }
        }

        for (const sCode of SOUND_CODES) {
          const sUrl =
            extractUrl(cs.getPropertyValue(`--theme-sound-set-mp3-${sCode}`)) ||
            extractUrl(cs.getPropertyValue(`--theme-sound-set-ogg-${sCode}`)) ||
            extractUrl(cs.getPropertyValue(`--theme-sound-set-wav-${sCode}`));
          if (sUrl && !theme.soundUrls[sCode]) {
            theme.soundUrls[sCode] = sUrl;
          }
        }
      }
    } catch {}

    return theme;
  }

  function readChessComAnalysisGlobal() {
    try {
      const a = window.chesscom?.analysis;
      if (!a || typeof a !== 'object') return null;
      return {
        pgn: typeof a.pgn === 'string' && a.pgn.trim() ? a.pgn.trim() : null,
        gameId: a.gameId ? String(a.gameId) : null,
        gameUuid: a.gameUuid ? String(a.gameUuid) : null,
        gameType: a.gameType ? String(a.gameType).toLowerCase() : null,
        userDetails: a.userDetails && typeof a.userDetails === 'object' ? a.userDetails : null
      };
    } catch {
      return null;
    }
  }

  function readMainWorldSnapshot() {
    const { boardEl, game } = findChessComBoardAndGame();
    const mainTheme = readMainWorldTheme(game);
    const analysisData = readChessComAnalysisGlobal();
    const loggedInUser = detectLoggedInChessComUser();

    if (!game) {
      return {
        hasGameObject: false,
        hasBoardEl: Boolean(boardEl),
        loggedInUser,
        playingAs: null,
        gameMode: null,
        currentFen: null,
        mainTheme,
        analysisData,
        isGameOver: Boolean(analysisData?.pgn)
      };
    }

    let currentFen = null;
    try {
      if (typeof game.getFEN === 'function') {
        currentFen = game.getFEN();
      } else if (typeof game.getPosition === 'function') {
        const pos = game.getPosition();
        if (typeof pos?.fen === 'string') currentFen = pos.fen;
      }
    } catch {}

    // playingAs can reflect only the board orientation.
    let isUserPlayingExplicit = game.isUserPlaying === true || game.isCurrentUserPlaying === true;
    try {
      if (typeof game.isUserPlaying === 'function' && game.isUserPlaying() === true) isUserPlayingExplicit = true;
    } catch {}
    let playingAs = null;
    let gameMode = null;
    try {
      if (typeof game.getPlayingAs === 'function') {
        playingAs = game.getPlayingAs();
      }
      if (typeof game.getMode === 'function') {
        const m = game.getMode();
        if (m !== undefined && m !== null) {
          if (m.isUserPlaying === true || m.isCurrentUserPlaying === true) isUserPlayingExplicit = true;
          gameMode = typeof m === 'string' ? m : (m.name || m.mode || m.type || m.id || null);
          if (!gameMode && typeof m === 'object' && (m.isSpectating || m.watching)) {
            gameMode = 'spectating';
          }
        }
      }
    } catch {}

    let pgn = null;
    try {
      if (typeof game.getPGN === 'function') {
        pgn = game.getPGN();
      }
    } catch {}
    if ((!pgn || !pgn.trim()) && analysisData?.pgn) {
      pgn = analysisData.pgn;
    }

    let tcn = null;
    try {
      if (typeof game.getTCN === 'function') {
        tcn = game.getTCN();
      } else if (typeof game.getMoveList === 'function') {
        const ml = game.getMoveList();
        if (typeof ml === 'string') tcn = ml;
      }
    } catch {}

    let headers = null;
    try {
      if (typeof game.getHeaders === 'function') {
        headers = game.getHeaders();
      } else if (game.headers && typeof game.headers === 'object') {
        headers = { ...game.headers };
      }
    } catch {}

    let isGameOver = false;
    try {
      if (typeof game.isGameOver === 'function') {
        isGameOver = Boolean(game.isGameOver());
      } else if (typeof game.getPositionInfo === 'function') {
        isGameOver = Boolean(game.getPositionInfo()?.gameOver);
      } else if (typeof game.isGameOver === 'boolean') {
        isGameOver = game.isGameOver;
      }
    } catch {}

    let rawResult = null;
    try {
      if (headers && headers.Result) {
        rawResult = normalizeResultToken(headers.Result);
      }
      if (!rawResult && typeof game.getResult === 'function') {
        rawResult = normalizeResultToken(game.getResult());
      }
      if (!rawResult && typeof pgn === 'string') {
        const m = pgn.match(/\[Result\s+"([^"]+)"\]/i) || pgn.match(/(1-0|0-1|1\/2-1\/2|½-½)\s*$/);
        if (m) rawResult = normalizeResultToken(m[1]);
      }
    } catch {}

    let isFlipped = false;
    let isReadOnly = false;
    let gameOptions = null;
    try {
      const opts = typeof game.getOptions === 'function' ? game.getOptions() : null;
      if (opts && typeof opts === 'object') {
        if (opts.isUserPlaying === true || opts.isCurrentUserPlaying === true) isUserPlayingExplicit = true;
        gameOptions = {
          boardStyle: opts.boardStyle || null,
          pieceStyle: opts.pieceStyle || null,
          soundTheme: opts.soundTheme || null
        };
        if (playingAs === null && opts.playingAs !== undefined) {
          playingAs = opts.playingAs;
        }
        if (!gameMode) {
          const optMode = typeof opts.mode === 'string' ? opts.mode : opts.gameMode;
          if (typeof optMode === 'string' && optMode.trim()) {
            gameMode = optMode.trim();
          }
        }
        if (
          opts.isReadOnly === true ||
          opts.readOnly === true ||
          opts.interactionMode === 'view' ||
          opts.canMove === false ||
          opts.allowDragging === false ||
          opts.canDrag === false ||
          opts.editable === false ||
          opts.isEditable === false ||
          opts.isSpectator === true ||
          playingAs === 0 ||
          ('playingAs' in opts && opts.playingAs === null)
        ) {
          isReadOnly = true;
        }
      }
      if (!isReadOnly && typeof game.isReadOnly === 'function') {
        isReadOnly = Boolean(game.isReadOnly());
      }
      if (opts && typeof opts.flipped === 'boolean') {
        isFlipped = opts.flipped;
      } else if (playingAs === 2) {
        isFlipped = true;
      } else if (boardEl) {
        isFlipped =
          boardEl.classList.contains('flipped') ||
          boardEl.getAttribute('flipped') === 'true';
      }
    } catch {}

    let controllerMoves = [];
    try {
      if (typeof game.getRawLines === 'function') {
        const lines = game.getRawLines();
        if (Array.isArray(lines) && Array.isArray(lines[0])) {
          controllerMoves = lines[0]
            .map((node) => node?.san || node?.move || '')
            .filter(Boolean);
        }
      } else if (typeof game.history === 'function') {
        const hist = game.history();
        if (Array.isArray(hist)) {
          controllerMoves = hist.map((m) => (typeof m === 'string' ? m : m?.san || '')).filter(Boolean);
        }
      }
    } catch {}

    return {
      hasGameObject: true,
      hasBoardEl: Boolean(boardEl),
      loggedInUser,
      playingAs,
      isUserPlayingExplicit,
      gameMode,
      isReadOnly,
      currentFen: typeof currentFen === 'string' && currentFen.trim() ? currentFen.trim() : null,
      isGameOver: isGameOver || Boolean(rawResult) || Boolean(analysisData?.pgn),
      result: rawResult,
      pgn: typeof pgn === 'string' && pgn.trim().length > 0 ? pgn.trim() : null,
      tcn: typeof tcn === 'string' && tcn.trim().length >= 2 ? tcn.trim() : null,
      headers: headers && typeof headers === 'object' ? headers : null,
      controllerMoves,
      gameOptions,
      mainTheme,
      analysisData,
      isFlipped
    };
  }

  let lastBroadcastSig = '';
  let pollTimer = null;

  function broadcastSnapshot(force = true) {
    const detail = readMainWorldSnapshot();
    const sig = [
      detail.hasGameObject ? 1 : 0,
      detail.hasBoardEl ? 1 : 0,
      detail.currentFen || '',
      detail.isGameOver ? 1 : 0,
      detail.result || '',
      detail.isFlipped ? 1 : 0,
      detail.isReadOnly ? 1 : 0,
      detail.gameMode || '',
      detail.isUserPlayingExplicit ? 1 : 0,
      Array.isArray(detail.controllerMoves) ? detail.controllerMoves.length : 0,
      detail.loggedInUser || '',
      window.location.pathname
    ].join('|');

    if (!force && sig === lastBroadcastSig) {
      return detail;
    }
    lastBroadcastSig = sig;
    let payloadDetail = detail;
    try {
      payloadDetail = JSON.stringify(detail);
    } catch {}
    window.dispatchEvent(new CustomEvent('CLGR_MAIN_WORLD_STATE', { detail: payloadDetail }));
    return detail;
  }

  function scheduleNextPoll(delayMs) {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      if (document.hidden) {
        scheduleNextPoll(2000);
        return;
      }
      const detail = broadcastSnapshot(false);
      scheduleNextPoll(detail.hasGameObject || detail.hasBoardEl ? 500 : 2500);
    }, delayMs);
  }

  const onVisibilityChange = () => {
    if (!document.hidden) {
      const detail = broadcastSnapshot(true);
      scheduleNextPoll(detail.hasGameObject || detail.hasBoardEl ? 500 : 2500);
    }
  };
  const onForceSnapshot = () => broadcastSnapshot(true);

  window.addEventListener('CLGR_REQUEST_MAIN_WORLD_STATE', onForceSnapshot);
  window.addEventListener('CLGR_FORCE_MAIN_POLL', onForceSnapshot);
  document.addEventListener('visibilitychange', onVisibilityChange);

  const initSnap = broadcastSnapshot(true);
  scheduleNextPoll(initSnap.hasGameObject || initSnap.hasBoardEl ? 500 : 2500);

  window.__CLGR_BRIDGE_INSTANCE__ = {
    destroy() {
      clearTimeout(pollTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('CLGR_REQUEST_MAIN_WORLD_STATE', onForceSnapshot);
      window.removeEventListener('CLGR_FORCE_MAIN_POLL', onForceSnapshot);
    }
  };
})();
