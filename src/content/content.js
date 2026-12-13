/**
 * Chess.com Content Script (Anti-Cheat Post-Game Gate + 2026 Theme, Sound, TCN & Callback Extractor).
 * - Copies the user's exact Chess.com board image, 12 piece sprites, coordinate colors, highlight color,
 *   background, and sound theme (--theme-sound-set-mp3-*) from MAIN world themeAssets, :root --theme-*
 *   CSS variables (assets-themes.chess.com), and /themes/css?board_size=200&pieces_size=150.
 * - Decodes Chess.com TCN move lists (decodeTCN) and fetches post-game data from /callback/live/game/{id},
 *   /callback/daily/game/{id}, /{computer|coach}/callback/game/{id}, and /callback/analysis/game/{type}/{id}.
 * - Automatically opens the standalone Local Game Review window as soon as a game finishes.
 * - Responds to toolbar icon clicks (EXTRACT_GAME_FOR_POPUP) on any finished Chess.com game or analysis page.
 * - Never loads or runs any chess engine on Chess.com itself.
 */

(function () {
  const INJECTED_ATTR = 'data-clgr-injected';
  const TERMINAL_RESULT_REGEX = /^(1-0|0-1|1\/2-1\/2|½-½)$/;
  const SAN_MOVE_REGEX = /^([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](=[QRBN])?|O-O-O|O-O|0-0-0|0-0)[+#]?$/;
  const GAME_ID_PATTERN = '(?:\\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';

  // Official Chess.com TCN encoding tables (from shared.eager.js)
  const TCN_CHARS =
    'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++=';
  const PROMO_PIECES = 'qnrbkp';

  // Official Chess.com boardStyle slug -> CDN folder mapping (from shared.eager.js Aa dictionary)
  const BOARD_CDN_PATH_MAP = {
    default: 'green',
    green: 'green',
    wood: 'dark_wood',
    dark_wood: 'dark_wood',
    woodmid: 'dark_wood',
    wooddark: 'burled_wood',
    burled_wood: 'burled_wood',
    woodlight: 'parchment',
    parchment: 'parchment',
    walnut: 'walnut',
    glass: 'glass',
    icy_sea: 'icy_sea',
    '8_bit': '8_bit',
    bases: 'bases',
    blue: 'blue',
    brown: 'brown',
    bubblegum: 'bubblegum',
    pink: 'bubblegum',
    checkers: 'checkers',
    dash: 'dash',
    graffiti: 'graffiti',
    marblebrown: 'graffiti',
    light: 'light',
    grey: 'light',
    lolz: 'lolz',
    marble: 'marble',
    metal: 'metal',
    neon: 'neon',
    newspaper: 'newspaper',
    orange: 'orange',
    overlay: 'overlay',
    purple: 'purple',
    red: 'red',
    sand: 'sand',
    sky: 'sky',
    stone: 'stone',
    tan: 'tan',
    natural: 'tan',
    tournament: 'tournament',
    winboard: 'tournament',
    translucent: 'translucent',
    blackwhite: 'translucent',
    nature: 'translucent'
  };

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

  const ChessLib =
    typeof ChessCore !== 'undefined'
      ? ChessCore
      : typeof require === 'function'
        ? (() => {
            try {
              return require('../review/js/chess.js');
            } catch {
              return null;
            }
          })()
        : null;

  let latestMainWorldState = { hasGameObject: false };
  let lastAutoTriggeredSig = null;
  let cachedFetchedThemeVars = {};
  let themeCssFetchPromise = null;
  const callbackGameCache = new Map();

  /**
   * Decodes a Chess.com TCN (Two-Character Notation) string into [{ from, to, promotion?, drop? }].
   * Extracted directly from Chess.com's production shared.eager.js bundle.
   * @param {string} tcnStr
   * @returns {Array<{from?: string, to: string, promotion?: string, drop?: string}>}
   */
  function decodeTCN(tcnStr) {
    if (typeof tcnStr !== 'string' || tcnStr.length < 2) return [];
    const moves = [];
    for (let c = 0; c + 1 < tcnStr.length; c += 2) {
      const move = {};
      const v = TCN_CHARS.indexOf(tcnStr[c]);
      let w = TCN_CHARS.indexOf(tcnStr[c + 1]);
      if (v < 0 || w < 0) continue;
      if (w > 63) {
        move.promotion = PROMO_PIECES[Math.floor((w - 64) / 3)];
        w = v + (v < 16 ? -8 : 8) + ((w - 1) % 3) - 1;
      }
      if (v > 75) {
        move.drop = PROMO_PIECES[v - 79];
      } else {
        move.from = TCN_CHARS[v % 8] + (Math.floor(v / 8) + 1);
      }
      move.to = TCN_CHARS[w % 8] + (Math.floor(w / 8) + 1);
      moves.push(move);
    }
    return moves;
  }

  /**
   * Converts a Chess.com TCN string into an array of canonical SAN moves using ChessCore.
   * @param {string} tcnStr
   * @param {string} [startFen]
   * @returns {string[]}
   */
  function decodeTCNToSanMoves(tcnStr, startFen) {
    const rawMoves = decodeTCN(tcnStr);
    if (rawMoves.length === 0) return [];

    if (ChessLib && ChessLib.ChessGame) {
      try {
        const game = new ChessLib.ChessGame(startFen);
        const sanList = [];
        for (const m of rawMoves) {
          if (!m.from || !m.to) break;
          let played = game.move({ from: m.from, to: m.to, promotion: m.promotion });
          if (!played) {
            let altTo = null;
            if (m.from === 'e1' && m.to === 'h1') altTo = 'g1';
            else if (m.from === 'e1' && m.to === 'a1') altTo = 'c1';
            else if (m.from === 'e8' && m.to === 'h8') altTo = 'g8';
            else if (m.from === 'e8' && m.to === 'a8') altTo = 'c8';
            if (altTo) {
              played = game.move({ from: m.from, to: altTo, promotion: m.promotion });
            }
          }
          if (!played) break;
          sanList.push(played.san);
        }
        if (sanList.length === rawMoves.length && sanList.length > 0) {
          return sanList;
        }
      } catch {}
    }

    return rawMoves
      .filter((m) => m.from && m.to)
      .map((m) => `${m.from}${m.to}${m.promotion || ''}`);
  }

  /**
   * Pure validation helper used by both runtime detection and unit tests.
   * Ensures live games cannot trigger analysis.
   * @param {object} state
   * @returns {{ allowed: boolean, result: string|null, reason: string }}
   */
  function validateGameIsFinished(state) {
    if (!state || typeof state !== 'object') {
      return { allowed: false, result: null, reason: 'Invalid game state.' };
    }

    if (state.hasLiveControls === true) {
      return {
        allowed: false,
        result: null,
        reason: 'Live game controls (Resign/Abort/Draw) are active.'
      };
    }

    const normalizedResult =
      state.result === '½-½' ? '1/2-1/2' : (state.result || null);

    if (normalizedResult === '*') {
      return {
        allowed: false,
        result: '*',
        reason: 'Game is currently in progress (*).'
      };
    }

    const hasTerminalResult =
      normalizedResult === '1-0' ||
      normalizedResult === '0-1' ||
      normalizedResult === '1/2-1/2';

    const hasFinishedSignal =
      Boolean(state.hasGameOverModal) ||
      Boolean(state.hasGameReviewCta) ||
      Boolean(state.mainWorldGameOver) ||
      Boolean(state.callbackGameOver) ||
      Boolean(state.isAnalysisUrl) ||
      hasTerminalResult;

    if (!hasFinishedSignal) {
      return {
        allowed: false,
        result: null,
        reason: 'No finished game state detected.'
      };
    }

    return {
      allowed: true,
      result: hasTerminalResult ? normalizedResult : '1-0',
      reason: 'Game finished.'
    };
  }

  /**
   * Fail-closed anti-cheat validator for the Spectator Evaluation Bar.
   * Requires both absence of player signals AND positive spectator/route verification.
   * Note: On Chess.com's `<wc-chess-board>`, `game.getPlayingAs()` returns `1` or `2`
   * for board orientation even while spectating, so player participation is determined
   * via live player controls, explicit player flags, route allowlisting, and identity verification.
   * @param {object} ctx
   * @returns {{ allowed: boolean, reason: string }}
   */
  function validateSpectatorEvalAllowed(ctx) {
    if (!ctx || typeof ctx !== 'object') {
      return { allowed: false, reason: 'Invalid spectator context.' };
    }
    if (ctx.spectatorEvalBarEnabled === false) {
      return { allowed: false, reason: 'Spectator Eval Bar toggle is OFF.' };
    }

    const path = String(ctx.pathname || '').toLowerCase();
    if (/^\/(puzzles|drills|classroom|lessons|analysis|solo-chess)(\/|$)/i.test(path)) {
      return { allowed: false, reason: 'Route does not use spectator eval bar.' };
    }
    if (/^\/play\/(computer|coach)(\/|$)/i.test(path)) {
      return { allowed: false, reason: 'Blocked during computer/coach play.' };
    }

    const isBroadcastRoute =
      /^\/(watch|tv|events|live|play\/online\/watch|tournament|tournaments|play\/arena)(\/|$)/i.test(path) ||
      Boolean(ctx.isWatchTabActive);
    const isLiveOrDailyGameRoute =
      /^\/(game\/(live|daily|\d+)|live\/game|daily\/game)(\/|$)/i.test(path);

    if (!isBroadcastRoute && !isLiveOrDailyGameRoute) {
      return { allowed: false, reason: 'Fail-closed: Route is not an allowed spectator view.' };
    }

    if (!ctx.hasBoard || !ctx.fen) {
      return { allowed: false, reason: 'No active chessboard/FEN found.' };
    }

    if (ctx.hasLivePlayerControls === true) {
      return { allowed: false, reason: 'Anti-cheat block: Live player controls are active.' };
    }

    if (ctx.isUserPlayingExplicit === true) {
      return { allowed: false, reason: 'Anti-cheat block: User is an active player.' };
    }

    const me = String(ctx.loggedInUser || '').trim().toLowerCase();
    const w = String(ctx.whiteUsername || '').trim().toLowerCase();
    const b = String(ctx.blackUsername || '').trim().toLowerCase();
    const isOngoing = ctx.isGameOver !== true;

    if (isOngoing && me && (me === w || me === b)) {
      return { allowed: false, reason: 'Anti-cheat block: Logged-in user matches one of the active players.' };
    }

    const hasTwoNamedPlayers = Boolean(
      w && b && w !== 'white' && b !== 'black' && w !== 'opponent' && b !== 'opponent' && w !== b
    );
    const modeStr = String(ctx.gameMode || '').toLowerCase();
    const verifiedSpectatorMode =
      ['watch', 'watching', 'spectate', 'spectating', 'observe', 'observing', 'observer', 'broadcast', 'tv', 'events'].includes(modeStr) ||
      ctx.hasExplicitSpectatorSignal === true;
    const verifiedThirdPartyUser = Boolean(me && hasTwoNamedPlayers && me !== w && me !== b);
    const verifiedGuestSpectator = Boolean(
      ctx.isLoggedOut === true &&
      hasTwoNamedPlayers &&
      !w.startsWith('guest') &&
      !b.startsWith('guest')
    );

    // Fail-closed on ongoing /game/live or /game/daily URLs: require positive non-player proof!
    if (isOngoing && isLiveOrDailyGameRoute && !isBroadcastRoute) {
      if (!hasTwoNamedPlayers) {
        return { allowed: false, reason: 'Fail-closed: Player usernames not verified.' };
      }
      if (!verifiedThirdPartyUser && !verifiedSpectatorMode && !verifiedGuestSpectator) {
        return { allowed: false, reason: 'Fail-closed: Cannot positively verify non-player spectator status.' };
      }
    }

    if (ctx.hasNativeEvalBar === true) {
      return { allowed: false, reason: 'Native Chess.com evaluation bar is already visible.' };
    }

    return { allowed: true, reason: 'Verified spectator session.' };
  }

  /**
   * Cleans a single SAN move token from a Chess.com move-list DOM node.
   * @param {Element} node
   * @param {Document} doc
   * @returns {string|null}
   */
  function cleanSanFromMoveNode(node, doc = typeof document !== 'undefined' ? document : null) {
    if (!node) return null;

    const target = node.querySelector?.('.node-highlight-content') || node;
    const clone = target.cloneNode(true);

    if (clone.querySelectorAll) {
      const noise = clone.querySelectorAll(
        '.move-time, [class*="time"], [class*="clock"], [class*="score"], [class*="eval"], .glyph, svg'
      );
      noise.forEach((el) => el.remove());

      const figs = clone.querySelectorAll('[data-figurine]');
      figs.forEach((el) => {
        const piece = (el.getAttribute('data-figurine') || '').trim();
        if (doc && doc.createTextNode) {
          el.replaceWith(doc.createTextNode(piece));
        } else {
          el.textContent = piece;
        }
      });
    }

    let san = (clone.textContent || '').replace(/\s+/g, '').trim();
    san = san.replace(/^\d+\.+/, '').replace(/[!?]+$/g, '').trim();

    if (!san || TERMINAL_RESULT_REGEX.test(san) || san === '*') return null;

    san = san.replace(/^0-0-0/, 'O-O-O').replace(/^0-0/, 'O-O');
    san = san.replace(/^([a-h](?:x[a-h])?[18])([QRBN])([+#]?)$/, '$1=$2$3');

    if (SAN_MOVE_REGEX.test(san)) {
      return san;
    }
    return null;
  }

  /**
   * Parses `--theme-*` custom properties out of a CSS string (such as `/themes/css`).
   * @param {string} cssText
   * @returns {Record<string, string>}
   */
  function parseThemeCssVariables(cssText) {
    const vars = {};
    if (typeof cssText !== 'string' || !cssText) return vars;
    const regex = /(--theme-[a-z0-9_-]+)\s*:\s*([^;\}]+)/gi;
    let m;
    while ((m = regex.exec(cssText)) !== null) {
      vars[m[1].toLowerCase()] = m[2].trim();
    }
    return vars;
  }

  /**
   * Asynchronously fetches Chess.com's active theme stylesheet (`/themes/css?board_size=200&pieces_size=150`)
   * once per page session if `:root` custom properties are not already accessible.
   */
  async function ensureThemeStylesheetLoaded() {
    if (Object.keys(cachedFetchedThemeVars).length > 0) return cachedFetchedThemeVars;
    if (typeof fetch !== 'function' || typeof document === 'undefined') return {};
    if (themeCssFetchPromise) return themeCssFetchPromise;

    themeCssFetchPromise = (async () => {
      try {
        const linkEl = document.querySelector('link#active-theme-variables, link[href*="/themes/css"]');
        const href = linkEl?.href || 'https://www.chess.com/themes/css?board_size=200&pieces_size=150';
        const res = await fetch(href, { credentials: 'include' });
        if (res.ok) {
          const cssText = await res.text();
          cachedFetchedThemeVars = parseThemeCssVariables(cssText);
        }
      } catch {}
      return cachedFetchedThemeVars;
    })();

    return themeCssFetchPromise;
  }

  /**
   * Requests a fresh snapshot from page-bridge.js (MAIN world) and waits briefly for the reply.
   */
  function requestFreshMainWorldState(timeoutMs = 200) {
    if (typeof window === 'undefined') return Promise.resolve(latestMainWorldState);
    return new Promise((resolve) => {
      let done = false;
      const onState = (e) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        window.removeEventListener('CLGR_MAIN_WORLD_STATE', onState);
        if (e?.detail && typeof e.detail === 'object') {
          latestMainWorldState = e.detail;
        }
        resolve(latestMainWorldState);
      };
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        window.removeEventListener('CLGR_MAIN_WORLD_STATE', onState);
        resolve(latestMainWorldState);
      }, timeoutMs);

      window.addEventListener('CLGR_MAIN_WORLD_STATE', onState);
      window.dispatchEvent(new CustomEvent('CLGR_REQUEST_MAIN_WORLD_STATE'));
    });
  }

  /**
   * Extracts the user's exact Chess.com board image URL, piece sprite URLs, sound URLs,
   * coordinate colors, move-highlight color, and page background theme from
   * MAIN-world `themeAssets`, 2026 `:root` `--theme-*` CSS variables (`assets-themes.chess.com`),
   * `<style>` tags, and computed element styles.
   * @param {Document} doc
   * @param {Window} win
   * @returns {object}
   */
  function extractExactChessComTheme(doc = document, win = window) {
    const mainTheme = latestMainWorldState?.mainTheme || {};
    const gameOpts = latestMainWorldState?.gameOptions || {};

    let boardImageUrl = mainTheme.boardImageUrl || null;
    let boardTheme = (mainTheme.boardStyle || gameOpts.boardStyle || 'green').toLowerCase();
    let pieceSet = (mainTheme.pieceStyle || gameOpts.pieceStyle || 'neo').toLowerCase();
    let soundTheme = (mainTheme.soundTheme || gameOpts.soundTheme || 'default').toLowerCase();
    let pieceBaseTemplate = null;
    let highlightColor = mainTheme.highlightColor || 'rgba(255, 255, 51, 0.5)';
    let coordLightColor = mainTheme.coordLightColor || null;
    let coordDarkColor = mainTheme.coordDarkColor || null;
    let pageBgColor = mainTheme.pageBgColor || null;
    let pageBgImage = mainTheme.pageBgImage || null;
    const directPieceUrls = { ...(mainTheme.pieceUrls || {}) };
    const soundUrls = { ...(mainTheme.soundUrls || {}) };

    const extractUrlFromCss = (cssVal) => {
      if (!cssVal || cssVal === 'none') return null;
      const s = String(cssVal).trim();
      const m = s.match(/url\(["']?([^"')]+)["']?\)/i);
      const url = m ? (m[1] || '').trim() : (/^https?:\/\//i.test(s) ? s : null);
      if (!url || /^data:/i.test(url)) return null;
      return url;
    };

    const cssVars = { ...cachedFetchedThemeVars };

    const styles = Array.from(doc?.querySelectorAll?.('style') || []);
    for (const st of styles) {
      if (st.id === 'clgr-night-mode-style' || st.getAttribute?.('data-clgr-ui') === 'true') continue;
      const cssText = st.textContent || '';
      Object.assign(cssVars, parseThemeCssVariables(cssText));

      if (!boardImageUrl) {
        const bm =
          cssText.match(/https?:\/\/assets-themes\.chess\.com\/image\/[^\/"')\s]+\/\d+\.(?:png|jpg|webp|svg)/i) ||
          cssText.match(/https?:\/\/[^"')\s]+(?:chess-themes\/)?boards\/([^\/"')\s]+)\/\d+\.(?:png|jpg|webp|svg)/i);
        if (bm) {
          boardImageUrl = bm[0];
          if (bm[1]) boardTheme = bm[1].toLowerCase();
        }
      }
      if (!pieceBaseTemplate) {
        const pm =
          cssText.match(/(https?:\/\/assets-themes\.chess\.com\/image\/([^\/"')\s]+)\/(\d+))\/[wb][pnbrqk]\.(png|svg|webp)/i) ||
          cssText.match(/(https?:\/\/[^"')\s]+chess-themes\/pieces\/([^\/"')\s]+)\/(\d+))\/[wb][pnbrqk]\.(png|svg|webp)/i);
        if (pm) {
          pieceBaseTemplate = { prefix: pm[1], set: pm[2].toLowerCase(), size: pm[3], ext: pm[4] };
          pieceSet = pm[2].toLowerCase();
        }
      }
    }

    if (win?.getComputedStyle) {
      const roots = [doc?.documentElement, doc?.body].filter(Boolean);
      const varNames = [
        '--theme-board-style-image',
        '--theme-board-style-coordinate-color-light',
        '--theme-board-style-coordinate-color-dark',
        '--theme-board-style-highlight-color',
        '--theme-background-color',
        '--theme-background-image',
        ...PIECE_CODES.map((c) => `--theme-piece-set-${c}`),
        ...SOUND_CODES.map((s) => `--theme-sound-set-mp3-${s}`)
      ];
      for (const rootEl of roots) {
        const cs = win.getComputedStyle(rootEl);
        if (!cs || typeof cs.getPropertyValue !== 'function') continue;
        for (const vName of varNames) {
          const val = (cs.getPropertyValue(vName) || '').trim();
          if (val) cssVars[vName] = val;
        }
      }
    }

    const rootBoardUrl = extractUrlFromCss(cssVars['--theme-board-style-image']);
    if (rootBoardUrl) {
      boardImageUrl = rootBoardUrl;
      const slugMatch =
        rootBoardUrl.match(/boards\/([^/]+)\//i) ||
        rootBoardUrl.match(/assets-themes\.chess\.com\/image\/([^/]+)\//i);
      if (slugMatch) boardTheme = slugMatch[1].toLowerCase();
    }

    const isNightDomActive = doc?.documentElement?.getAttribute?.('data-clgr-night') === 'true';
    if (!isNightDomActive) {
      if (cssVars['--theme-board-style-coordinate-color-light']) {
        coordLightColor = cssVars['--theme-board-style-coordinate-color-light'];
      }
      if (cssVars['--theme-board-style-coordinate-color-dark']) {
        coordDarkColor = cssVars['--theme-board-style-coordinate-color-dark'];
      }
      if (cssVars['--theme-board-style-highlight-color']) {
        highlightColor = cssVars['--theme-board-style-highlight-color'];
      }
    }
    if (cssVars['--theme-background-color']) {
      const bgCol = cssVars['--theme-background-color'];
      if (!bgCol.startsWith('var(')) pageBgColor = bgCol;
    }
    const rootBgImg = extractUrlFromCss(cssVars['--theme-background-image']);
    if (rootBgImg) {
      pageBgImage = rootBgImg;
    }

    for (const code of PIECE_CODES) {
      const pUrl = extractUrlFromCss(cssVars[`--theme-piece-set-${code}`]);
      if (pUrl) {
        const key = code[0] === 'w' ? code[1].toUpperCase() : code[1].toLowerCase();
        directPieceUrls[key] = pUrl;
      }
    }

    for (const sCode of SOUND_CODES) {
      const sUrl = extractUrlFromCss(cssVars[`--theme-sound-set-mp3-${sCode}`]);
      if (sUrl) {
        soundUrls[sCode] = sUrl;
        const themeMatch = sUrl.match(/sounds\/_MP3_\/([^/]+)\//i);
        if (themeMatch && soundTheme === 'default') {
          soundTheme = themeMatch[1].toLowerCase();
        }
      }
    }

    // Inspect computed style on the board element itself
    const boardSelectors = [
      'wc-chess-board',
      'chess-board',
      '#board-single',
      '#board-layout-chessboard .board',
      '.board'
    ];
    let boardEl = null;
    for (const sel of boardSelectors) {
      const candidate = doc?.querySelector?.(sel);
      if (candidate) {
        boardEl = boardEl || candidate;
        if (win?.getComputedStyle) {
          const bg = win.getComputedStyle(candidate).backgroundImage;
          const url = extractUrlFromCss(bg);
          if (url && !boardImageUrl) {
            boardImageUrl = url;
            const bm =
              url.match(/boards\/([^/]+)\//i) ||
              url.match(/assets-themes\.chess\.com\/image\/([^/]+)\//i);
            if (bm) boardTheme = bm[1].toLowerCase();
          }
        }
      }
    }

    // Inspect computed style on any .piece element on the board
    if (Object.keys(directPieceUrls).length < 12 && !pieceBaseTemplate && win?.getComputedStyle) {
      const pieces = Array.from(doc?.querySelectorAll?.('.piece') || []);
      for (const pEl of pieces) {
        const bg = win.getComputedStyle(pEl).backgroundImage;
        const url = extractUrlFromCss(bg);
        if (url) {
          const pm =
            url.match(/^(https?:\/\/assets-themes\.chess\.com\/image\/([^/]+)\/(\d+))\/[wb][pnbrqk]\.(png|svg|webp)/i) ||
            url.match(/^(https?:\/\/.+?\/pieces\/([^/]+)\/(\d+))\/[wb][pnbrqk]\.(png|svg|webp)/i);
          if (pm) {
            pieceBaseTemplate = { prefix: pm[1], set: pm[2].toLowerCase(), size: pm[3], ext: pm[4] };
            pieceSet = pm[2].toLowerCase();
            break;
          }
        }
      }
    }

    // Fallback class inspection if board URL was relative or class-based
    const classStr = `${boardEl?.className || ''} ${doc?.body?.className || ''}`.toLowerCase();
    if (boardTheme === 'green' && !boardImageUrl) {
      for (const slug of Object.keys(BOARD_CDN_PATH_MAP)) {
        if (slug !== 'default' && slug !== 'green' && classStr.includes(slug)) {
          boardTheme = slug;
          break;
        }
      }
    }

    const mappedBoardPath = BOARD_CDN_PATH_MAP[boardTheme] || boardTheme || 'green';
    if (!boardImageUrl) {
      boardImageUrl = `https://images.chesscomfiles.com/chess-themes/boards/${mappedBoardPath}/200.png`;
    }

    const pieceUrls = {};
    const prefix = pieceBaseTemplate
      ? pieceBaseTemplate.prefix
      : `https://images.chesscomfiles.com/chess-themes/pieces/${pieceSet}/150`;
    const ext = pieceBaseTemplate ? pieceBaseTemplate.ext : 'png';

    for (const code of PIECE_CODES) {
      const key = code[0] === 'w' ? code[1].toUpperCase() : code[1].toLowerCase();
      pieceUrls[key] = directPieceUrls[key] || `${prefix}/${code}.${ext}`;
    }

    if (win?.getComputedStyle) {
      const hlEl = doc?.querySelector?.('.highlight');
      if (hlEl) {
        const cs = win.getComputedStyle(hlEl);
        if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') {
          highlightColor = cs.backgroundColor;
        }
      }
      if (doc?.body) {
        const bcs = win.getComputedStyle(doc.body);
        if (!pageBgColor && bcs.backgroundColor && bcs.backgroundColor !== 'rgba(0, 0, 0, 0)') {
          pageBgColor = bcs.backgroundColor;
        }
        const bodyBgUrl = extractUrlFromCss(bcs.backgroundImage);
        if (!pageBgImage && bodyBgUrl) {
          pageBgImage = bodyBgUrl;
        }
      }
    }

    const isFlipped =
      Boolean(latestMainWorldState?.isFlipped) ||
      Boolean(boardEl?.classList?.contains('flipped')) ||
      boardEl?.getAttribute?.('flipped') === 'true' ||
      Boolean(doc?.querySelector?.('.board-flipped'));

    return {
      boardTheme: mappedBoardPath,
      boardImageUrl,
      pieceSet,
      pieceUrls,
      soundTheme,
      soundUrls,
      highlightColor,
      coordLightColor,
      coordDarkColor,
      pageBgColor,
      pageBgImage,
      isFlipped
    };
  }

  /**
   * Detects the current Chess.com game type and ID (numeric or UUID) from URL, MAIN world, or DOM links.
   * @param {Document} doc
   * @param {Location} loc
   * @returns {{ type: string, id: string, isAnalysisPage: boolean } | null}
   */
  function detectChessComGameRef(doc = document, loc = window.location) {
    const pathname = loc?.pathname || '';
    const search = loc?.search || '';
    const hash = loc?.hash || '';

    const analysisRegex = new RegExp(`\\/analysis\\/game\\/(live|daily|computer|coach|pgn|master)\\/(${GAME_ID_PATTERN})`, 'i');
    let m = pathname.match(analysisRegex);
    if (m) {
      return { type: m[1].toLowerCase(), id: m[2], isAnalysisPage: true };
    }

    const libRegex = /\/analysis\/collection\/[^/]+\/([^/?#]+)/i;
    m = pathname.match(libRegex);
    if (m) {
      return { type: 'library', id: m[1], isAnalysisPage: true };
    }

    const gameRegex = new RegExp(`\\/game\\/(live|daily|computer|coach)\\/(${GAME_ID_PATTERN})`, 'i');
    m = pathname.match(gameRegex);
    if (m) {
      return { type: m[1].toLowerCase(), id: m[2], isAnalysisPage: false };
    }

    const altGameRegex = new RegExp(`\\/(live|daily)\\/game\\/(${GAME_ID_PATTERN})`, 'i');
    m = pathname.match(altGameRegex);
    if (m) {
      return { type: m[1].toLowerCase(), id: m[2], isAnalysisPage: false };
    }

    const bareGameRegex = new RegExp(`\\/game\\/(${GAME_ID_PATTERN})`, 'i');
    m = pathname.match(bareGameRegex);
    if (m) {
      return { type: 'live', id: m[1], isAnalysisPage: false };
    }

    const queryRegex = new RegExp(`[?&]gameId=(${GAME_ID_PATTERN})`, 'i');
    m = search.match(queryRegex) || hash.match(new RegExp(`#g=(${GAME_ID_PATTERN})`, 'i'));
    if (m) {
      return {
        type: pathname.includes('daily') ? 'daily' : 'live',
        id: m[1],
        isAnalysisPage: pathname.includes('/analysis')
      };
    }

    // Check window.chesscom.analysis from MAIN world
    const ad = latestMainWorldState?.analysisData;
    if (ad && (ad.gameId || ad.gameUuid)) {
      return {
        type: ad.gameType || 'live',
        id: ad.gameId || ad.gameUuid,
        isAnalysisPage: pathname.includes('/analysis')
      };
    }

    if (doc?.querySelectorAll) {
      const links = doc.querySelectorAll(
        'a[href*="/analysis/game/"], a[href*="/game/live/"], a[href*="/game/daily/"], a[href*="/game/computer/"]'
      );
      const linkRegex = new RegExp(`\\/(?:analysis\\/)?game\\/(live|daily|computer|coach|pgn)\\/(${GAME_ID_PATTERN})`, 'i');
      for (const a of links) {
        const href = a.getAttribute('href') || '';
        const lm = href.match(linkRegex);
        if (lm) {
          return {
            type: lm[1].toLowerCase(),
            id: lm[2],
            isAnalysisPage: pathname.includes('/analysis')
          };
        }
      }
    }

    return null;
  }

  /**
   * Fetches authoritative game data from Chess.com's same-origin callback endpoints:
   * - `/callback/live/game/{id}`
   * - `/callback/daily/game/{id}`
   * - `/{computer|coach}/callback/game/{id}`
   * - `/callback/analysis/game/{type}/{id}` (returns `{ pgn }`)
   * - `/callback/analysis/library/{id}` (returns `{ pgn }`)
   * @param {{ type: string, id: string }} gameRef
   * @returns {Promise<object|null>}
   */
  async function fetchChessComCallbackGame(gameRef) {
    if (!gameRef || !gameRef.id || typeof fetch !== 'function') return null;
    const type = gameRef.type === 'pgn' ? 'live' : (gameRef.type || 'live');
    const cacheKey = `${type}:${gameRef.id}`;
    const existing = callbackGameCache.get(cacheKey);
    if (existing && (existing.isFinished || Date.now() - existing.fetchedAt < 2500)) {
      return existing;
    }

    const idEnc = encodeURIComponent(gameRef.id);
    const typeEnc = encodeURIComponent(type);
    const candidateUrls = [];

    if (type === 'library') {
      candidateUrls.push(`https://www.chess.com/callback/analysis/library/${idEnc}`);
    } else if (type === 'computer' || type === 'coach') {
      candidateUrls.push(`https://www.chess.com/${typeEnc}/callback/game/${idEnc}`);
      candidateUrls.push(`https://www.chess.com/callback/${typeEnc}/game/${idEnc}`);
    } else if (type === 'daily') {
      candidateUrls.push(`https://www.chess.com/callback/daily/game/${idEnc}`);
      candidateUrls.push(`https://www.chess.com/callback/analysis/game/daily/${idEnc}`);
    } else {
      candidateUrls.push(`https://www.chess.com/callback/live/game/${idEnc}`);
      candidateUrls.push(`https://www.chess.com/callback/analysis/game/live/${idEnc}`);
    }

    for (const url of candidateUrls) {
      try {
        const res = await fetch(url, { credentials: 'include' });
        if (!res.ok) continue;
        const data = await res.json();
        if (!data) continue;

        // Case 1: /callback/analysis/game/{type}/{id} or /callback/analysis/library/{id} returns { pgn }
        if (typeof data.pgn === 'string' && data.pgn.trim().length > 10) {
          const pgn = data.pgn.trim();
          const resMatch = pgn.match(/\[Result\s+"([^"]+)"\]/i) || pgn.match(/(1-0|0-1|1\/2-1\/2|½-½)\s*$/);
          const rawRes = resMatch ? resMatch[1].trim() : null;
          const normRes =
            rawRes === '½-½' || rawRes === '0.5-0.5'
              ? '1/2-1/2'
              : TERMINAL_RESULT_REGEX.test(rawRes || '')
                ? rawRes
                : null;
          const entry = {
            type,
            id: gameRef.id,
            isFinished: Boolean(normRes),
            result: normRes,
            pgn,
            tcn: null,
            headers: {},
            players: null,
            fetchedAt: Date.now()
          };
          callbackGameCache.set(cacheKey, entry);
          return entry;
        }

        // Case 2: /callback/live/game/{id} or /computer/callback/game/{id} returns { game, players }
        if (data.game && typeof data.game === 'object') {
          const g = data.game;
          const headers = g.pgnHeaders && typeof g.pgnHeaders === 'object' ? g.pgnHeaders : {};
          const rawRes = headers.Result ? String(headers.Result).trim() : null;
          const normRes =
            rawRes === '½-½' || rawRes === '0.5-0.5'
              ? '1/2-1/2'
              : TERMINAL_RESULT_REGEX.test(rawRes || '')
                ? rawRes
                : null;

          const isFinished =
            Boolean(g.isFinished) ||
            g.status === 'finished' ||
            Boolean(normRes);

          const entry = {
            type,
            id: gameRef.id,
            isFinished,
            result: normRes,
            pgn: typeof g.pgn === 'string' && g.pgn.trim() ? g.pgn.trim() : null,
            tcn: typeof g.moveList === 'string' ? g.moveList : null,
            moveTimestamps: g.moveTimestamps || null,
            headers,
            players: data.players || null,
            fetchedAt: Date.now()
          };
          callbackGameCache.set(cacheKey, entry);
          return entry;
        }
      } catch {}
    }

    return null;
  }

  function getCachedCallbackGame() {
    const ref = detectChessComGameRef();
    if (!ref) return null;
    const type = ref.type === 'pgn' ? 'live' : (ref.type || 'live');
    return callbackGameCache.get(`${type}:${ref.id}`) || null;
  }

  function isVisible(el) {
    if (!el || !(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function detectLiveGameControls() {
    if (window.location.pathname.includes('/analysis/')) {
      return false;
    }

    const gameOverVisible = document.querySelector(
      '.game-over-modal-content, .game-over-header-component, [data-cy="game-over-modal"], .game-review-buttons-component, [data-cy="game-review-button"], [data-cy="new-game-button"], [data-cy="rematch-button"]'
    );
    if (gameOverVisible && isVisible(gameOverVisible)) {
      return false;
    }

    const liveSelectors = [
      'button[data-cy="resign-button"]',
      'button[data-cy="abort-button"]',
      'button[data-cy="draw-button"]',
      '[data-cy*="resign" i]',
      '[data-cy*="abort" i]',
      '.resign-button-component',
      '.abort-button-component',
      '.draw-button-component',
      'button[aria-label*="Resign" i]',
      'button[aria-label*="Abort" i]',
      'button[aria-label*="Offer Draw" i]',
      'button[aria-label*="Draw" i][class*="draw"]'
    ];
    for (const sel of liveSelectors) {
      const el = document.querySelector(sel);
      if (el && isVisible(el) && !el.disabled) {
        return true;
      }
    }

    const sidebarScopes = document.querySelectorAll(
      '#board-layout-sidebar, .sidebar-component, .board-layout-sidebar, .game-controls-controller-component, .live-game-buttons-component'
    );
    for (const scope of sidebarScopes) {
      const buttons = scope.querySelectorAll('button');
      for (const btn of buttons) {
        if (!btn || btn.disabled || !isVisible(btn)) continue;
        const txt = (btn.textContent || '').trim();
        const aria = (btn.getAttribute('aria-label') || '').trim();
        if (/^(resign|abort|offer draw)$/i.test(txt) || /^(resign|abort|offer draw)$/i.test(aria)) {
          return true;
        }
      }
    }
    return false;
  }

  function detectTerminalResultFromDom() {
    if (latestMainWorldState?.result) {
      return latestMainWorldState.result;
    }
    const cb = getCachedCallbackGame();
    if (cb?.result) {
      return cb.result;
    }

    const resultCandidates = document.querySelectorAll(
      '.game-over-header-component, .game-over-modal-content, .game-over-message-component, .result-row, .move-list-result, [data-cy="game-over-modal"], wc-simple-move-list .result, .vertical-move-list .result, .game-result'
    );
    for (const el of resultCandidates) {
      const text = (el.textContent || '').trim();
      const match = text.match(/\b(1-0|0-1|1\/2-1\/2|½-½)\b/);
      if (match) {
        return match[1] === '½-½' ? '1/2-1/2' : match[1];
      }
      if (/white won/i.test(text)) return '1-0';
      if (/black won/i.test(text)) return '0-1';
      if (/draw|stalemate|repetition|agreement|insufficient/i.test(text)) return '1/2-1/2';
    }

    const moveList = document.querySelector('wc-simple-move-list, .move-list, .vertical-move-list');
    if (moveList) {
      const searchRoot = moveList.shadowRoot || moveList;
      const text = (searchRoot.textContent || '').trim();
      const tailMatch = text.match(/(1-0|0-1|1\/2-1\/2|½-½)\s*$/);
      if (tailMatch) {
        return tailMatch[1] === '½-½' ? '1/2-1/2' : tailMatch[1];
      }
    }

    return null;
  }

  function inspectPageGameState() {
    const hasLiveControls = detectLiveGameControls();
    const hasGameOverModal = Boolean(
      document.querySelector(
        '.game-over-modal-content, .game-over-header-component, [data-cy="game-over-modal"], .board-modal-container .game-over-dialog-content'
      )
    );
    const hasGameReviewCta = Boolean(
      document.querySelector(
        '.game-review-buttons-component, [data-cy="game-review-button"], [data-cy="new-game-button"], [data-cy="rematch-button"], a[href*="/analysis/game/"], .tab-review-component, .overview-view-component, .move-by-move-component'
      )
    );
    const cb = getCachedCallbackGame();
    const isAnalysisUrl = window.location.pathname.includes('/analysis/');
    const result = detectTerminalResultFromDom();

    return {
      hasLiveControls,
      hasGameOverModal,
      hasGameReviewCta,
      mainWorldGameOver: Boolean(latestMainWorldState?.isGameOver),
      callbackGameOver: Boolean(cb?.isFinished),
      isAnalysisUrl,
      result
    };
  }

  function extractMovesFromDom() {
    const containers = [
      document.querySelector('wc-simple-move-list'),
      document.querySelector('wc-move-list'),
      document.querySelector('.move-list'),
      document.querySelector('.vertical-move-list'),
      document.querySelector('.play-controller-moveList'),
      document.querySelector('.move-by-move-move-list-container'),
      document
    ].filter(Boolean);

    const nodeSelectors = [
      '[data-ply]',
      '.main-line-ply',
      '.node',
      '.move-text-component',
      '.got-move'
    ];

    for (const container of containers) {
      const searchRoot = container.shadowRoot || container;
      for (const sel of nodeSelectors) {
        let nodes = Array.from(searchRoot.querySelectorAll(sel));
        if (nodes.length === 0) continue;

        nodes = nodes.filter((n) => !n.closest('.variation, .sub-variation'));
        if (nodes.length > 0 && nodes[0].hasAttribute('data-ply')) {
          nodes.sort((a, b) => Number(a.getAttribute('data-ply')) - Number(b.getAttribute('data-ply')));
        }

        const moves = [];
        for (const node of nodes) {
          const san = cleanSanFromMoveNode(node, document);
          if (san) moves.push(san);
        }
        if (moves.length >= 2) {
          return moves;
        }
      }
    }

    if (Array.isArray(latestMainWorldState?.controllerMoves) && latestMainWorldState.controllerMoves.length >= 2) {
      return latestMainWorldState.controllerMoves;
    }

    return [];
  }

  function extractPlayerMetadata(isFlipped) {
    const parsePlayerEl = (container, fallbackName) => {
      if (!container) {
        return { username: fallbackName, rating: '', avatar: '', clock: '', title: '' };
      }
      const nameEl = container.querySelector(
        '.user-username-component, [data-test-element="user-tagline-username"], .user-tagline-username, .cc-user-username-component, .user-username-link, .cc-user-username-link, [data-cy="user-tagline-username"], [data-username], a[href*="/member/"]'
      );
      const ratingEl = container.querySelector(
        '.user-tagline-rating, [data-test-element="user-tagline-rating"], .cc-user-rating-default'
      );
      const titleEl = container.querySelector('.user-chess-title-component, .cc-user-title-component');
      const avatarEl = container.querySelector('img.user-avatar-component, img.cc-avatar-img, img[src*="avatars"], img');
      const clockContainer = (container.closest('.board-layout-player') || container.parentElement)?.querySelector(
        '.clock-time-monospace, .clock-component'
      );

      const rawRating = (ratingEl?.textContent || '').replace(/[()]/g, '').trim();
      const rawName = (nameEl?.getAttribute?.('data-username') || nameEl?.textContent || fallbackName).trim();
      return {
        username: rawName || fallbackName,
        rating: rawRating,
        title: (titleEl?.textContent || '').trim(),
        avatar: avatarEl?.src || avatarEl?.getAttribute('src') || '',
        clock: (clockContainer?.textContent || '').trim()
      };
    };

    const topEl = document.querySelector(
      '.board-layout-top .player-component, #board-layout-player-top, .board-layout-player-top, .board-layout-top, .player-top, [data-cy="player-top"], [data-test-element="player-top"]'
    );
    const bottomEl = document.querySelector(
      '.board-layout-bottom .player-component, #board-layout-player-bottom, .board-layout-player-bottom, .board-layout-bottom, .player-bottom, [data-cy="player-bottom"], [data-test-element="player-bottom"]'
    );

    const fallbackTop = isFlipped ? 'White' : 'Black';
    const fallbackBottom = isFlipped ? 'Black' : 'White';
    const topPlayer = parsePlayerEl(topEl, fallbackTop);
    const bottomPlayer = parsePlayerEl(bottomEl, fallbackBottom);

    if (topPlayer.username === fallbackTop || bottomPlayer.username === fallbackBottom) {
      const boardEl = findPrimaryBoardElement();
      const boardScope =
        boardEl?.closest?.('#board-layout-main, .board-layout-main, .board-layout-container, main') ||
        boardEl?.parentElement?.parentElement;
      if (boardScope && boardScope.querySelectorAll) {
        const foundNames = Array.from(
          boardScope.querySelectorAll(
            '[data-test-element="user-tagline-username"], .cc-user-username-component, .user-username-component, .user-tagline-username, .user-username-link'
          )
        )
          .filter(
            (el) =>
              el &&
              !el.closest?.('#sb, .nav-menu-area, [data-cy="nav-menu"], [data-clgr-ui="true"]') &&
              isVisible(el)
          )
          .map((el) => ({
            name: (el.getAttribute?.('data-username') || el.textContent || '').trim(),
            top: el.getBoundingClientRect?.().top || 0
          }))
          .filter((item) => Boolean(item.name));

        foundNames.sort((a, b) => a.top - b.top);
        if (foundNames.length >= 2) {
          if (topPlayer.username === fallbackTop) {
            topPlayer.username = foundNames[0].name;
          }
          const bottomCandidate = foundNames[foundNames.length - 1].name;
          if (bottomPlayer.username === fallbackBottom && bottomCandidate !== topPlayer.username) {
            bottomPlayer.username = bottomCandidate;
          }
        }
      }
    }

    const players = isFlipped
      ? { white: topPlayer, black: bottomPlayer }
      : { white: bottomPlayer, black: topPlayer };

    // Enrich from window.chesscom.analysis.userDetails if present
    const ud = latestMainWorldState?.analysisData?.userDetails;
    if (ud && typeof ud === 'object') {
      for (const side of ['white', 'black']) {
        const u = ud[side];
        if (!u || typeof u !== 'object') continue;
        const target = players[side];
        if (u.username && (!target.username || target.username === 'White' || target.username === 'Black')) {
          target.username = u.username;
        }
        if (u.rating && !target.rating) target.rating = String(u.rating);
        if (u.avatarUrl && !target.avatar) target.avatar = u.avatarUrl;
        if (u.title && !target.title) target.title = u.title;
      }
    }

    // Enrich from callback API players if available
    const cb = getCachedCallbackGame();
    if (cb?.players) {
      const pList = [cb.players.top, cb.players.bottom].filter(Boolean);
      for (const p of pList) {
        const isBlack = p.color === 'black' || p.color === 2;
        const target = isBlack ? players.black : players.white;
        if (p.username && (!target.username || target.username === 'White' || target.username === 'Black')) {
          target.username = p.username;
        }
        if (p.rating && !target.rating) {
          target.rating = String(p.rating);
        }
        if (p.avatarUrl && !target.avatar) {
          target.avatar = p.avatarUrl;
        }
        if (p.chessTitle && !target.title) {
          target.title = p.chessTitle;
        }
      }
    }

    const h = latestMainWorldState?.headers || cb?.headers;
    if (h) {
      if ((!players.white.username || players.white.username === 'White') && h.White) {
        players.white.username = h.White;
      }
      if ((!players.black.username || players.black.username === 'Black') && h.Black) {
        players.black.username = h.Black;
      }
      if (!players.white.rating && h.WhiteElo) players.white.rating = String(h.WhiteElo);
      if (!players.black.rating && h.BlackElo) players.black.rating = String(h.BlackElo);
    }

    return players;
  }

  /**
   * Formats Chess.com `moveTimestamps` tenths-of-seconds (e.g. 3000 -> "0:05:00.0", 2985 -> "0:04:58.5")
   * into standard PGN `[%clk H:MM:SS.d]` strings.
   */
  function formatTenthsToClkTag(rawTenths) {
    const num = Number(rawTenths);
    if (!Number.isFinite(num) || num < 0) return null;
    const totalSec = num / 10;
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = (totalSec % 60).toFixed(1);
    const [secWhole, secFrac] = secs.split('.');
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secWhole).padStart(2, '0')}.${secFrac}`;
  }

  function parseMoveTimestampsList(moveTimestamps) {
    if (!moveTimestamps) return [];
    if (Array.isArray(moveTimestamps)) return moveTimestamps;
    if (typeof moveTimestamps === 'string') {
      return moveTimestamps
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
    return [];
  }

  function buildPgnString(moves, players, result, extraHeaders = null, moveTimestamps = null) {
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '.');
    const h = extraHeaders && typeof extraHeaders === 'object' ? extraHeaders : {};
    const headers = [
      `[Event "${(h.Event || 'Chess.com Game').replace(/"/g, '')}"]`,
      `[Site "Chess.com"]`,
      `[Date "${(h.Date || today).replace(/"/g, '')}"]`,
      `[White "${(players.white.username || h.White || 'White').replace(/"/g, '')}"]`,
      `[Black "${(players.black.username || h.Black || 'Black').replace(/"/g, '')}"]`,
      players.white.rating || h.WhiteElo ? `[WhiteElo "${players.white.rating || h.WhiteElo}"]` : null,
      players.black.rating || h.BlackElo ? `[BlackElo "${players.black.rating || h.BlackElo}"]` : null,
      h.TimeControl ? `[TimeControl "${String(h.TimeControl).replace(/"/g, '')}"]` : null,
      h.ECO ? `[ECO "${String(h.ECO).replace(/"/g, '')}"]` : null,
      h.FEN ? `[SetUp "1"]\n[FEN "${String(h.FEN).replace(/"/g, '')}"]` : null,
      `[Result "${result}"]`
    ].filter(Boolean);

    const tsList = parseMoveTimestampsList(moveTimestamps);
    const formatMoveWithClock = (san, idx) => {
      if (!san) return '';
      const clk = idx < tsList.length ? formatTenthsToClkTag(tsList[idx]) : null;
      return clk ? `${san} {[%clk ${clk}]}` : san;
    };

    const pairs = [];
    for (let i = 0; i < moves.length; i += 2) {
      const num = Math.floor(i / 2) + 1;
      const w = formatMoveWithClock(moves[i], i);
      const b = moves[i + 1] ? formatMoveWithClock(moves[i + 1], i + 1) : '';
      pairs.push(b ? `${num}. ${w} ${b}` : `${num}. ${w}`);
    }
    pairs.push(result);

    return `${headers.join('\n')}\n\n${pairs.join(' ')}`;
  }

  function ensureTerminalResultInPgn(rawPgn, verifiedResult) {
    let pgn = rawPgn.trim();
    if (/\[Result\s+"(\*|[^"]*)"\]/i.test(pgn)) {
      pgn = pgn.replace(/\[Result\s+"(\*|[^"]*)"\]/i, `[Result "${verifiedResult}"]`);
    } else {
      pgn = `[Result "${verifiedResult}"]\n` + pgn;
    }
    if (/\*\s*$/.test(pgn)) {
      pgn = pgn.replace(/\*\s*$/, verifiedResult);
    } else if (!/(1-0|0-1|1\/2-1\/2|½-½)\s*$/.test(pgn)) {
      pgn = `${pgn} ${verifiedResult}`;
    }
    return pgn;
  }

  function collectFinishedGamePayload() {
    window.dispatchEvent(new CustomEvent('CLGR_REQUEST_MAIN_WORLD_STATE'));
    const theme = extractExactChessComTheme(document, window);
    const pageState = inspectPageGameState();
    const gate = validateGameIsFinished(pageState);

    if (!gate.allowed) {
      const specCheck = checkCurrentPageSpectatorGate();
      return {
        ok: false,
        isLiveGame: pageState.hasLiveControls,
        isSpectating: specCheck.allowed,
        spectatorReason: specCheck.reason,
        theme,
        error: gate.reason
      };
    }

    const cb = getCachedCallbackGame();
    const players = extractPlayerMetadata(theme.isFlipped);
    const result = gate.result || cb?.result || '1-0';
    const extraHeaders = latestMainWorldState?.headers || cb?.headers || null;
    const startFen = extraHeaders?.FEN || undefined;

    const moveTimestamps = cb?.moveTimestamps || null;
    let pgn = '';
    if (latestMainWorldState?.pgn && /\d+\.\s*\S+/.test(latestMainWorldState.pgn)) {
      pgn = ensureTerminalResultInPgn(latestMainWorldState.pgn, result);
    } else if (cb?.pgn && /\d+\.\s*\S+/.test(cb.pgn)) {
      pgn = ensureTerminalResultInPgn(cb.pgn, result);
    } else if (latestMainWorldState?.tcn) {
      const tcnMoves = decodeTCNToSanMoves(latestMainWorldState.tcn, startFen);
      if (tcnMoves.length > 0) {
        pgn = buildPgnString(tcnMoves, players, result, extraHeaders, moveTimestamps);
      }
    }

    if (!pgn && cb?.tcn) {
      const cbMoves = decodeTCNToSanMoves(cb.tcn, startFen);
      if (cbMoves.length > 0) {
        pgn = buildPgnString(cbMoves, players, result, extraHeaders, moveTimestamps);
      }
    }

    if (!pgn) {
      const sharePgnEl = document.querySelector('textarea.share-menu-tab-pgn-textarea, textarea[name="pgn"]');
      if (sharePgnEl && sharePgnEl.value && sharePgnEl.value.trim().length > 10) {
        pgn = ensureTerminalResultInPgn(sharePgnEl.value.trim(), result);
      } else {
        const moves = extractMovesFromDom();
        if (moves.length === 0) {
          return {
            ok: false,
            isLiveGame: false,
            theme,
            error: 'Could not read moves from the board.'
          };
        }
        pgn = buildPgnString(moves, players, result, extraHeaders, moveTimestamps);
      }
    }

    const gameRef = detectChessComGameRef();
    const refKey = gameRef ? `${gameRef.type}:${gameRef.id}` : window.location.pathname;
    const gameSignature = `${refKey}|${result}|${pgn.length}|${pgn.slice(-48)}`;

    return {
      ok: true,
      theme,
      payload: {
        isFinished: true,
        result,
        pgn,
        players,
        theme,
        orientation: theme.isFlipped ? 'black' : 'white',
        sourceUrl: window.location.href,
        gameSignature
      }
    };
  }

  async function collectFinishedGamePayloadAsync() {
    await Promise.all([
      ensureThemeStylesheetLoaded(),
      requestFreshMainWorldState(220)
    ]);
    const ref = detectChessComGameRef();
    if (ref) {
      await fetchChessComCallbackGame(ref);
    }
    return collectFinishedGamePayload();
  }

  let dismissedFloatingForSig = null;

  function showToast(message) {
    const existing = document.querySelector('.clgr-toast');
    if (existing) existing.remove();
    const toast = document.createElement('div');
    toast.className = 'clgr-toast';
    toast.setAttribute('data-clgr-ui', 'true');
    toast.textContent = message;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 4500);
  }

  function computeFloatingLeftOffset() {
    const navRail = document.querySelector('#sb, .nav-menu-area, [data-cy="nav-menu"], .layout-sidebar');
    if (navRail && isVisible(navRail)) {
      const rect = navRail.getBoundingClientRect();
      if (rect.left <= 20 && rect.width >= 40 && rect.width <= 260) {
        return Math.round(rect.right + 14);
      }
    }
    return 16;
  }

  function isHorizontalContainer(el) {
    if (!el || !window.getComputedStyle) return false;
    const cs = window.getComputedStyle(el);
    if (cs.display.includes('flex') && cs.flexDirection === 'row' && cs.flexWrap === 'nowrap') {
      return true;
    }
    if (cs.display.includes('grid')) {
      const cols = (cs.gridTemplateColumns || '').trim().split(/\s+/).filter(Boolean);
      if (cols.length >= 2) return true;
    }
    return false;
  }

  /**
   * Builds a Shadow-DOM isolated Local Game Review button host so Chess.com's CSS
   * and Vue layout rules can never squish, clip, or restyle our button.
   * @param {boolean} isFloating
   * @param {string} gameSig
   */
  function createReviewButtonHost(isFloating = false, gameSig = '') {
    const host = document.createElement('div');
    host.setAttribute(INJECTED_ATTR, 'true');
    host.setAttribute('data-clgr-ui', 'true');
    host.setAttribute('data-clgr-mode', isFloating ? 'floating' : 'inline');
    host.className = isFloating ? 'clgr-host-floating' : 'clgr-host-inline';

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          display: block;
          width: ${isFloating ? 'auto' : '100%'};
          box-sizing: border-box;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, Helvetica, Arial, sans-serif;
        }
        .wrap {
          display: inline-flex;
          align-items: center;
          width: ${isFloating ? 'auto' : '100%'};
          box-sizing: border-box;
          ${isFloating
            ? 'gap: 4px; padding: 4px 6px 4px 7px; border-radius: 999px; background: rgba(38, 36, 33, 0.94); backdrop-filter: blur(10px); border: 1px solid rgba(255, 255, 255, 0.13); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.44); transition: border-color 0.15s ease, box-shadow 0.15s ease;'
            : ''}
        }
        ${isFloating ? '.wrap:hover { border-color: rgba(129, 182, 76, 0.55); box-shadow: 0 10px 28px rgba(0, 0, 0, 0.52); }' : ''}
        .btn {
          all: unset;
          box-sizing: border-box;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: ${isFloating ? '7px' : '8px'};
          width: ${isFloating ? 'auto' : '100%'};
          min-height: ${isFloating ? '24px' : '40px'};
          padding: ${isFloating ? '1px 4px 1px 0' : '9px 15px'};
          border-radius: ${isFloating ? '999px' : '8px'};
          border-bottom: ${isFloating ? 'none' : '2px solid #537a32'};
          background: ${isFloating ? 'transparent' : '#81b64c'};
          color: ${isFloating ? '#f1f1f1' : '#ffffff'};
          font-size: ${isFloating ? '12.5px' : '14px'};
          font-weight: ${isFloating ? '600' : '700'};
          line-height: 1.2;
          white-space: nowrap;
          text-shadow: ${isFloating ? 'none' : '0 1px 1px rgba(0, 0, 0, 0.22)'};
          cursor: pointer;
          transition: background-color 0.14s ease, color 0.14s ease, transform 0.08s ease;
          user-select: none;
        }
        .btn:hover:not(:disabled) {
          background: ${isFloating ? 'transparent' : '#95c85c'};
          color: #ffffff;
        }
        .btn:active:not(:disabled) {
          transform: translateY(1px);
          ${isFloating ? '' : 'border-bottom-width: 1px;'}
        }
        .btn:disabled {
          opacity: 0.72;
          cursor: wait;
        }
        .badge {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: ${isFloating ? '22px' : '18px'};
          height: ${isFloating ? '22px' : '18px'};
          border-radius: 50%;
          background: ${isFloating ? '#81b64c' : 'transparent'};
          flex-shrink: 0;
        }
        .icon {
          width: ${isFloating ? '12px' : '16px'};
          height: ${isFloating ? '12px' : '16px'};
          flex-shrink: 0;
        }
        .dismiss {
          all: unset;
          box-sizing: border-box;
          display: ${isFloating ? 'inline-flex' : 'none'};
          align-items: center;
          justify-content: center;
          width: 22px;
          height: 22px;
          border-radius: 50%;
          background: transparent;
          color: #9e9c99;
          font-size: 13px;
          font-weight: 600;
          line-height: 1;
          cursor: pointer;
          transition: background-color 0.14s ease, color 0.14s ease;
          user-select: none;
        }
        .dismiss:hover {
          background: rgba(255, 255, 255, 0.1);
          color: #ffffff;
        }
      </style>
      <div class="wrap">
        <button type="button" class="btn">
          <span class="badge">
            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 2.5l2.7 5.7 6.3.9-4.5 4.4 1.1 6.3L12 16.8l-5.6 3 1.1-6.3L3 9.1l6.3-.9L12 2.5z" fill="#ffffff"/>
            </svg>
          </span>
          <span class="label">Game Review</span>
        </button>
        <button type="button" class="dismiss" title="Hide" aria-label="Hide">×</button>
      </div>
    `;

    const btn = shadow.querySelector('.btn');
    const labelEl = shadow.querySelector('.label');
    const dismissBtn = shadow.querySelector('.dismiss');

    btn.addEventListener('click', async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (typeof chrome === 'undefined' || !chrome.runtime?.id) {
        showToast('Extension was reloaded — please refresh this Chess.com tab once.');
        return;
      }
      btn.disabled = true;
      const origLabel = labelEl.textContent;
      labelEl.textContent = 'Opening New Tab...';

      try {
        const extracted = await collectFinishedGamePayloadAsync();
        if (!extracted.ok) {
          showToast(extracted.error);
          return;
        }
        const res = await chrome.runtime.sendMessage({
          type: 'OPEN_LOCAL_REVIEW',
          autoTriggered: false,
          payload: extracted.payload
        });
        if (!res || !res.ok) {
          showToast(res?.error || 'Unable to launch Local Game Review.');
        }
      } catch (err) {
        showToast(`Extension error: ${err?.message || String(err)}`);
      } finally {
        btn.disabled = false;
        labelEl.textContent = origLabel;
      }
    });

    if (dismissBtn) {
      dismissBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        dismissedFloatingForSig = gameSig || window.location.pathname;
        host.remove();
      });
    }

    return host;
  }

  function removeInjectedButtons(exceptEl = null) {
    document.querySelectorAll(`[${INJECTED_ATTR}="true"]`).forEach((el) => {
      if (el !== exceptEl) el.remove();
    });
  }

  /**
   * Finds the cleanest, non-glitched DOM placement on Chess.com for the Local Game Review button.
   * Avoids squeezing into horizontal button rows and never overlaps the Analysis sidebar toolbar.
   * @returns {{ mode: 'inline'|'floating', parent: Element, afterNode: Element|null } | null}
   */
  function findBestInjectionPlacement() {
    // Priority 1: Visible Game Over Modal
    const modal = document.querySelector(
      '.game-over-modal-content, [data-cy="game-over-modal"], .board-modal-container .game-over-dialog-content'
    );
    if (modal && isVisible(modal) && modal.getBoundingClientRect().width >= 180) {
      const reviewBtnWrap = modal.querySelector(
        '.game-review-buttons-component, .game-over-modal-buttons, .game-over-buttons-component, [data-cy="game-review-button"]'
      );
      if (reviewBtnWrap && isVisible(reviewBtnWrap)) {
        if (reviewBtnWrap.matches('[data-cy="game-review-button"]')) {
          const p = reviewBtnWrap.parentElement;
          if (p && isHorizontalContainer(p) && p.parentElement && modal.contains(p.parentElement)) {
            return { mode: 'inline', parent: p.parentElement, afterNode: p };
          }
          return { mode: 'inline', parent: p || modal, afterNode: reviewBtnWrap };
        }
        if (isHorizontalContainer(reviewBtnWrap) && reviewBtnWrap.parentElement && modal.contains(reviewBtnWrap.parentElement)) {
          return { mode: 'inline', parent: reviewBtnWrap.parentElement, afterNode: reviewBtnWrap };
        }
        return { mode: 'inline', parent: reviewBtnWrap, afterNode: null };
      }
      return { mode: 'inline', parent: modal, afterNode: null };
    }

    // Priority 2: Visible Post-Game Review / Sidebar CTA Container (minimum 180px width to avoid collapsed drawers)
    const inlineSelectors = [
      '.game-review-buttons-component',
      '.tab-review-action-buttons',
      '.sidebar-tab-content-component .game-review-buttons-component'
    ];
    for (const sel of inlineSelectors) {
      const container = document.querySelector(sel);
      if (container && isVisible(container) && container.getBoundingClientRect().width >= 180) {
        if (isHorizontalContainer(container) && container.parentElement) {
          return { mode: 'inline', parent: container.parentElement, afterNode: container };
        }
        return { mode: 'inline', parent: container, afterNode: null };
      }
    }

    // Priority 3: Sleek Bottom-Right Floating Pill (clear of top-right toolbar & Chess.com nav rails)
    return { mode: 'floating', parent: document.body, afterNode: null };
  }

  function mountSingleReviewButton(gameSig) {
    const placement = findBestInjectionPlacement();
    if (!placement || !placement.parent) {
      removeInjectedButtons();
      return;
    }

    if (placement.mode === 'floating') {
      const sigKey = gameSig || window.location.pathname;
      if (dismissedFloatingForSig && dismissedFloatingForSig === sigKey) {
        removeInjectedButtons();
        return;
      }
      const existingFloat = document.querySelector(`[${INJECTED_ATTR}="true"][data-clgr-mode="floating"]`);
      if (existingFloat && existingFloat.isConnected) {
        removeInjectedButtons(existingFloat);
        return;
      }
      removeInjectedButtons();
      document.body.appendChild(createReviewButtonHost(true, gameSig));
      return;
    }

    // Check if our inline host is already cleanly mounted in the exact right parent
    const existingInline = Array.from(placement.parent.children).find(
      (c) => c.getAttribute?.(INJECTED_ATTR) === 'true' && c.getAttribute?.('data-clgr-mode') === 'inline'
    );
    if (existingInline && existingInline.isConnected) {
      removeInjectedButtons(existingInline);
      return;
    }

    removeInjectedButtons();
    const host = createReviewButtonHost(false, gameSig);
    if (placement.afterNode && placement.afterNode.parentElement === placement.parent) {
      placement.afterNode.insertAdjacentElement('afterend', host);
    } else {
      placement.parent.appendChild(host);
    }
  }

  /* -------------------- OG Spectator Evaluation Bar & Free Puzzles Launcher -------------------- */

  let liveFeatureSettings = {
    spectatorEvalBar: true,
    spectatorShowBestMove: true,
    autoWatchGames: false,
    nightDarkMode: false,
    puzzlesEnabled: true,
    analysisEnabled: true,
    spectatorExplainMove: true,
    evalBarDepth: 18
  };
  let spectatorExplainHost = null;
  let spectatorExplainKey = '';
  let spectatorSwingHost = null;
  let spectatorSwingTimer = null;
  let prevSpectatorSettledEval = null;
  let spectatorBlockedForSig = null;
  let autoWatchActiveGameId = null;
  let nightModeStyleEl = null;
  let autoWatchHost = null;
  let autoWatchInitialTimer = null;
  let autoWatchPollTimer = null;
  let autoWatchPollCount = 0;
  let autoWatchPollInFlight = false;
  let autoWatchCancelledForGame = null;
  let autoWatchFollowedPlayer = null;
  let autoWatchNavigated = false;
  const autoWatchUuidCache = new Map();
  let spectatorEvalHost = null;
  let spectatorShadowEls = null;
  let spectatorBoardOverlayHost = null;
  let spectatorOverlaySvg = null;
  let spectatorResizeObserver = null;
  let spectatorObservedBoard = null;
  let lastSpectatorFenSent = null;
  let lastSpectatorDepthSent = null;
  let spectatorReqCounter = 0;
  let activeSpectatorReqId = 0;
  let latestSpectatorEval = null;
  let cachedStoredChessComUser = null;
  let lastLoggedSpectatorBlockReason = null;
  let dismissedPuzzlesLauncher = false;

  /**
   * Exact Chess.com SVG arrow builder (9-vertex L-shaped Knight & 7-vertex straight polygon, 800x800 viewBox)
   * for Spectator Best-Move highlighting.
   */
  function buildSpectatorArrowPath(fromCol, fromRow, toCol, toRow) {
    const dc = toCol - fromCol;
    const dr = toRow - fromRow;
    if (dc === 0 && dr === 0) return '';

    const S = 100;
    const ox = fromCol * S + 50;
    const oy = fromRow * S + 50;
    const h = 11.5;
    const H = 29;
    const headLen = 44;
    const startOffset = 32;
    const toPath = (pts) =>
      pts.map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ') + ' Z';

    const isKnight =
      (Math.abs(dc) === 2 && Math.abs(dr) === 1) ||
      (Math.abs(dc) === 1 && Math.abs(dr) === 2);

    if (isKnight) {
      let ux, uy, vx, vy;
      if (Math.abs(dc) === 2) {
        ux = Math.sign(dc); uy = 0; vx = 0; vy = Math.sign(dr);
      } else {
        ux = 0; uy = Math.sign(dr); vx = Math.sign(dc); vy = 0;
      }
      const pt = (u, v) => [ox + u * ux + v * vx, oy + u * uy + v * vy];
      const elbowU = 2 * S;
      const tipV = S + 18;
      const baseV = tipV - headLen;
      return toPath([
        pt(startOffset, -h),
        pt(elbowU + h, -h),
        pt(elbowU + h, baseV),
        pt(elbowU + H, baseV),
        pt(elbowU, tipV),
        pt(elbowU - H, baseV),
        pt(elbowU - h, baseV),
        pt(elbowU - h, h),
        pt(startOffset, h)
      ]);
    }

    const dx = dc * S;
    const dy = dr * S;
    const len = Math.hypot(dx, dy);
    const ux = dx / len;
    const uy = dy / len;
    const vx = -uy;
    const vy = ux;
    const pt = (u, v) => [ox + u * ux + v * vx, oy + u * uy + v * vy];
    const sU = Math.min(startOffset, len * 0.28);
    const tipU = len + 18;
    const hLen = Math.min(headLen, (tipU - sU) * 0.56);
    const baseU = tipU - hLen;
    return toPath([
      pt(sU, -h),
      pt(baseU, -h),
      pt(baseU, -H),
      pt(tipU, 0),
      pt(baseU, H),
      pt(baseU, h),
      pt(sU, h)
    ]);
  }

  function buildSpectatorBestMoveOverlaySvgMarkup(bestMoveUci, isFlipped) {
    if (!bestMoveUci || typeof bestMoveUci !== 'string' || !/^[a-h][1-8][a-h][1-8]/i.test(bestMoveUci)) {
      return '';
    }
    const fColRaw = 'abcdefgh'.indexOf(bestMoveUci[0].toLowerCase());
    const fRowRaw = 8 - parseInt(bestMoveUci[1], 10);
    const tColRaw = 'abcdefgh'.indexOf(bestMoveUci[2].toLowerCase());
    const tRowRaw = 8 - parseInt(bestMoveUci[3], 10);
    if (fColRaw < 0 || tColRaw < 0 || fRowRaw < 0 || fRowRaw > 7 || tRowRaw < 0 || tRowRaw > 7) {
      return '';
    }

    const fromCol = isFlipped ? 7 - fColRaw : fColRaw;
    const fromRow = isFlipped ? 7 - fRowRaw : fRowRaw;
    const toCol = isFlipped ? 7 - tColRaw : tColRaw;
    const toRow = isFlipped ? 7 - tRowRaw : tRowRaw;
    const d = buildSpectatorArrowPath(fromCol, fromRow, toCol, toRow);

    return `
      <rect x="${fromCol * 100}" y="${fromRow * 100}" width="100" height="100" fill="rgba(150, 188, 75, 0.30)" />
      <rect x="${toCol * 100}" y="${toRow * 100}" width="100" height="100" fill="rgba(150, 188, 75, 0.40)" />
      ${d ? `<path d="${d}" fill="rgba(150, 188, 75, 0.88)" style="filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.25))" />` : ''}
    `;
  }

  function ensureSpectatorBoardOverlayDom() {
    if (spectatorBoardOverlayHost && spectatorBoardOverlayHost.isConnected && spectatorOverlaySvg) {
      return spectatorOverlaySvg;
    }
    if (spectatorBoardOverlayHost) spectatorBoardOverlayHost.remove();

    const host = document.createElement('div');
    host.className = 'clgr-spectator-board-overlay';
    host.setAttribute('data-clgr-ui', 'true');
    host.setAttribute('data-clgr-spectator-overlay', 'true');
    host.style.setProperty('position', 'fixed', 'important');
    host.style.setProperty('z-index', '9985', 'important');
    host.style.setProperty('margin', '0', 'important');
    host.style.setProperty('padding', '0', 'important');
    host.style.setProperty('border', 'none', 'important');
    host.style.setProperty('background', 'transparent', 'important');
    host.style.setProperty('box-sizing', 'border-box', 'important');
    host.style.setProperty('overflow', 'hidden', 'important');
    host.style.setProperty('pointer-events', 'none', 'important');

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          display: block;
          width: 100%;
          height: 100%;
          pointer-events: none;
        }
        svg {
          width: 100%;
          height: 100%;
          display: block;
          pointer-events: none;
        }
      </style>
      <svg viewBox="0 0 800 800" preserveAspectRatio="none" aria-hidden="true"></svg>
    `;

    document.body.appendChild(host);
    spectatorBoardOverlayHost = host;
    spectatorOverlaySvg = shadow.querySelector('svg');
    return spectatorOverlaySvg;
  }

  function getExactBoardGridRect(boardEl) {
    if (!boardEl || typeof boardEl.getBoundingClientRect !== 'function') return null;
    const innerBoard =
      boardEl.matches?.('wc-chess-board, chess-board')
        ? boardEl
        : (boardEl.querySelector?.('wc-chess-board, chess-board, .board') || boardEl);

    const gridLayer =
      innerBoard.querySelector?.('svg.coordinates, .board, canvas') ||
      innerBoard.shadowRoot?.querySelector?.('svg.coordinates, .board, canvas') ||
      null;

    if (gridLayer && typeof gridLayer.getBoundingClientRect === 'function') {
      const gRect = gridLayer.getBoundingClientRect();
      if (gRect.width >= 140 && gRect.height >= 140 && Math.abs(gRect.width - gRect.height) <= 16) {
        return {
          left: gRect.left,
          top: gRect.top,
          width: gRect.width,
          height: gRect.height,
          bottom: gRect.bottom,
          right: gRect.right
        };
      }
    }

    const rect = innerBoard.getBoundingClientRect();
    let padLeft = 0;
    let padTop = 0;
    let padRight = 0;
    let padBottom = 0;
    try {
      const cs = window.getComputedStyle(innerBoard);
      padLeft = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.borderLeftWidth) || 0);
      padTop = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.borderTopWidth) || 0);
      padRight = (parseFloat(cs.paddingRight) || 0) + (parseFloat(cs.borderRightWidth) || 0);
      padBottom = (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
    } catch {}

    const width = Math.max(0, rect.width - padLeft - padRight);
    const height = Math.max(0, rect.height - padTop - padBottom);
    const left = rect.left + padLeft;
    const top = rect.top + padTop;
    return {
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height
    };
  }

  function positionSpectatorBoardOverlay(boardEl) {
    if (!spectatorBoardOverlayHost || !boardEl) return;
    const rect = getExactBoardGridRect(boardEl);
    if (!rect || rect.width < 140 || rect.height < 140 || rect.bottom < 0 || rect.top > window.innerHeight) {
      spectatorBoardOverlayHost.style.setProperty('display', 'none', 'important');
      return;
    }
    spectatorBoardOverlayHost.style.setProperty('display', 'block', 'important');
    spectatorBoardOverlayHost.style.setProperty('left', `${rect.left.toFixed(2)}px`, 'important');
    spectatorBoardOverlayHost.style.setProperty('top', `${rect.top.toFixed(2)}px`, 'important');
    spectatorBoardOverlayHost.style.setProperty('width', `${rect.width.toFixed(2)}px`, 'important');
    spectatorBoardOverlayHost.style.setProperty('height', `${rect.height.toFixed(2)}px`, 'important');
  }

  function renderSpectatorBoardBestMove(evalData, currentFen, boardEl, isFlipped) {
    if (!boardEl || liveFeatureSettings.spectatorShowBestMove === false) {
      if (spectatorBoardOverlayHost) {
        spectatorBoardOverlayHost.remove();
        spectatorBoardOverlayHost = null;
        spectatorOverlaySvg = null;
      }
      removeSpectatorExplanation();
      return;
    }

    renderSpectatorExplanation(evalData, currentFen);
    const svg = ensureSpectatorBoardOverlayDom();
    positionSpectatorBoardOverlay(boardEl);

    // Clear stale arrow immediately if board moved to a new FEN while Stockfish computes the new best move
    if (!evalData || evalData.fen !== currentFen || !evalData.bestMoveUci) {
      svg.innerHTML = '';
      return;
    }
    svg.innerHTML = buildSpectatorBestMoveOverlaySvgMarkup(evalData.bestMoveUci, isFlipped);
  }

  /**
   * Explains WHY `uci` is the engine's best move by replaying Stockfish's principal
   * variation (`evalData.pvUci`) and describing the idea, the follow-up plan, the
   * expected continuation and the outcome. Pure heuristic using ChessCore helpers.
   * @param {string} fen
   * @param {string} uci
   * @param {{cp?: number, mate?: number|null, pvUci?: string[]}} evalData Scores are White-perspective.
   * @returns {{ san: string, idea: string, plan: string, line: string, outcome: string, text: string } | null}
   */
  function explainBestMoveText(fen, uci, evalData = {}) {
    const Ctor = ChessLib && ChessLib.ChessGame;
    if (!Ctor || !fen || !uci) return null;
    const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
    const VALS = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 99 };
    const CENTER = new Set(['d4', 'e4', 'd5', 'e5']);
    const first = String(uci).toLowerCase();
    const rawPv =
      Array.isArray(evalData.pvUci) && String(evalData.pvUci[0]).toLowerCase() === first
        ? evalData.pvUci.slice(0, 9).map((u) => String(u).toLowerCase())
        : [first];

    try {
      const game = new Ctor(fen);
      const mover = game.turn;
      const fenParts = String(fen).split(' ');
      const startFullmove = parseInt(fenParts[5], 10) || 1;
      const startMat = game.getMaterialInfo();
      const whoOf = (c) => (c === 'w' ? 'White' : 'Black');
      const steps = [];

      for (let idx = 0; idx < rawPv.length; idx++) {
        const side = game.turn;
        const opp = side === 'w' ? 'b' : 'w';
        const legal = game.legalMoves().find((m) => m.uci === rawPv[idx]);
        if (!legal) break;
        const piece = String(game.board[legal.from]).toLowerCase();
        const ownHang = game.getHangingPieces(side).map((h) => h.sq);
        const oppHang = new Set(game.getHangingPieces(opp).map((h) => h.sq));
        const oppPins = new Set(game.getPinnedPieces(opp).map((p) => p.sq));
        const rookFileOpen = (fileIdx) => {
          let own = 0;
          let any = 0;
          for (let r = 0; r < 8; r++) {
            const p = game.board[r * 8 + fileIdx];
            if (p && String(p).toLowerCase() === 'p') {
              any++;
              if ((p === p.toUpperCase()) === (side === 'w')) own++;
            }
          }
          return any === 0 ? 'open' : own === 0 ? 'semi' : null;
        };
        const fileKind = piece === 'r' || piece === 'q' ? rookFileOpen(legal.to % 8) : null;
        const prevCaptureSq = steps.length && steps[steps.length - 1].res.captured ? steps[steps.length - 1].res.to : null;

        const res = game.move(rawPv[idx]);
        if (!res) break;

        const name = NAMES[piece];
        const clauses = [];
        const posClauses = [];

        if (res.isCheckmate) clauses.push('delivers checkmate');
        if (res.captured) {
          const cap = String(res.captured).toLowerCase();
          const capName = NAMES[cap] || 'piece';
          const defended = game.getAttackers(res.toSq, opp).length > 0;
          if (prevCaptureSq === res.to) clauses.push(`recaptures the ${capName} on ${res.to}`);
          else if (!defended) clauses.push(`wins the undefended ${capName} on ${res.to}`);
          else if ((VALS[cap] || 0) >= (VALS[piece] || 0)) clauses.push(`takes the ${capName} on ${res.to}, and the exchange favors ${whoOf(side)}`);
          else clauses.push(`takes the ${capName} on ${res.to}`);
        }
        if (res.promotion) clauses.push(`promotes to a ${NAMES[String(res.promotion).toLowerCase()] || 'queen'}`);
        if (res.isCastle) clauses.push('castles, tucking the king away and bringing the rook into play');

        if (!res.isCheckmate) {
          const forks = game.getForkedTargets(res.toSq, side);
          if (forks.length >= 2 && game.seeCaptureGain(res.toSq, opp) < 100) {
            clauses.push(`forks the ${forks[0].name} on ${forks[0].sq} and the ${forks[1].name} on ${forks[1].sq}`);
          }
          const sk = game.getSkeweredTargets(res.toSq, side);
          if (sk) clauses.push(`skewers the ${sk.front.name} so the ${sk.back.name} behind it falls`);
          const newPins = game.getPinnedPieces(opp).filter((p) => !oppPins.has(p.sq));
          if (newPins.length) {
            clauses.push(`pins the ${newPins[0].name} on ${newPins[0].sq} to the ${newPins[0].pinnedToName}, so it cannot move freely`);
          }
          let disc = [];
          try { disc = game.getDiscoveredAttacks(res.fromSq, res.toSq, side) || []; } catch {}
          if (Array.isArray(disc) && disc.length > 0) clauses.push('uncovers a discovered attack from the piece behind it');
          if (res.isCheck) clauses.push('gives check, forcing a reply');
          if (ownHang.includes(res.from)) clauses.push(`moves the ${name} out of danger`);
          const threats = game.getHangingPieces(opp).filter((h) => !oppHang.has(h.sq) && h.sq !== res.to);
          if (threats.length && !res.captured) {
            clauses.push(`threatens to win the ${threats[0].name} on ${threats[0].sq}`);
          }
        }

        // Positional / strategic ideas
        if (piece === 'p') {
          const row = Math.floor(res.toSq / 8);
          const col = res.toSq % 8;
          const dir = side === 'w' ? -1 : 1;
          for (const dc of [-1, 1]) {
            const c2 = col + dc;
            const r2 = row + dir;
            if (c2 < 0 || c2 > 7 || r2 < 0 || r2 > 7) continue;
            const tp = game.board[r2 * 8 + c2];
            if (!tp || (tp === tp.toUpperCase()) === (side === 'w')) continue;
            const tt = String(tp).toLowerCase();
            if (tt !== 'p' && tt !== 'k') {
              posClauses.push(`chases the ${NAMES[tt]} on ${'abcdefgh'[c2]}${8 - r2} away`);
              break;
            }
          }
          const pass = game.getPassedPawns(side).find((p) => p.sq === res.to);
          if (pass && pass.rank >= 5) { const left = 8 - pass.rank; posClauses.push(`pushes a passed pawn to ${res.to}, just ${left === 1 ? 'one step' : left + ' steps'} from promotion`); }
          else if (pass) posClauses.push(`creates a passed pawn on ${res.to}`);
          if (CENTER.has(res.to)) posClauses.push(`stakes a claim in the center on ${res.to}`);
          if (!posClauses.length) posClauses.push(`gains space with the pawn on ${res.to}`);
        } else if (piece !== 'k') {
          const targets = [];
          for (let sq = 0; sq < 64; sq++) {
            const p = game.board[sq];
            if (!p || (p === p.toUpperCase()) === (side === 'w')) continue;
            const t = String(p).toLowerCase();
            if (t === 'k' || t === 'p') continue;
            if (game.getAttackers(sq, side).some((a) => a.sq === res.toSq)) {
              targets.push(`${NAMES[t]} on ${'abcdefgh'[sq % 8]}${8 - Math.floor(sq / 8)}`);
            }
          }
          const fromBack = res.from[1] === (side === 'w' ? '1' : '8');
          if ((piece === 'n' || piece === 'b') && fromBack) posClauses.push(`develops the ${name}`);
          else if ((piece === 'n' || piece === 'b') && CENTER.has(res.to)) posClauses.push(`centralizes the ${name} on ${res.to}`);
          if (fileKind === 'open') posClauses.push(`puts the ${name} on the open ${res.to[0]}-file`);
          else if (fileKind === 'semi') posClauses.push(`puts the ${name} on the half-open ${res.to[0]}-file, pressuring the opponent's pawns there`);
          const ek = game.findKing(opp);
          if (ek >= 0 && piece !== 'r' && Math.max(Math.abs((ek % 8) - (res.toSq % 8)), Math.abs(Math.floor(ek / 8) - Math.floor(res.toSq / 8))) <= 2) {
            posClauses.push(`brings the ${name} next to the enemy king`);
          }
          if (targets.length) posClauses.push(`eyes the ${targets.slice(0, 2).join(' and the ')}`);
          if (!posClauses.length) posClauses.push(`reroutes the ${name} to ${res.to}, a more active square`);
        } else {
          if (!res.isCastle) posClauses.push(`steps the king to ${res.to}`);
        }

        steps.push({ side, opp, piece, res, clauses: [...clauses, ...posClauses], tactical: clauses.length > 0 });
      }

      if (!steps.length) return null;

      const who = whoOf(mover);
      const oppWho = whoOf(mover === 'w' ? 'b' : 'w');
      const sign = mover === 'w' ? 1 : -1;
      const mate = evalData.mate;
      const rel = typeof evalData.cp === 'number' ? (evalData.cp * sign) / 100 : 0;
      const moverMates = mate !== null && mate !== undefined && mate !== 0 && (mate > 0) === (mover === 'w');

      // Idea: why the move itself
      const joinClauses = (arr, n) => {
        const a = arr.slice(0, n);
        return a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
      };
      let idea = `${who} ${joinClauses(steps[0].clauses, 3)}.`;

      // Expected line with move numbers
      let moveNo = startFullmove;
      let lineParts = [];
      steps.forEach((s, i) => {
        if (s.side === 'w') lineParts.push(`${moveNo}. ${s.res.san}`);
        else if (i === 0) lineParts.push(`${moveNo}... ${s.res.san}`);
        else lineParts.push(s.res.san);
        if (s.side === 'b') moveNo++;
      });
      const line = lineParts.join(' ');

      // Plan: opponent's best reply, then our follow-ups
      const planBits = [];
      if (steps.length >= 2) {
        const r = steps[1];
        let replyText = `replies ${r.res.san}`;
        const rc = r.clauses[0];
        if (rc) replyText += `, which ${rc}`;
        const follows = steps.filter((s, i) => i >= 2 && s.side === mover);
        if (follows.length) {
          const f1 = follows[0];
          planBits.push(`If ${oppWho} ${replyText}, ${who} continues with ${f1.res.san}, which ${joinClauses(f1.clauses, 2)}.`);
          if (follows[1]) planBits.push(`Then ${follows[1].res.san}, which ${joinClauses(follows[1].clauses, 2)}.`);
        } else {
          planBits.push(`The best defense is ${r.res.san}, which ${rc || 'holds on for now'}.`);
        }
      } else {
        planBits.push('Stockfish has not calculated a longer line yet.');
      }
      const plan = planBits.join(' ');

      // Outcome: material change along the line + evaluation
      const endMat = game.getMaterialInfo();
      const diffNow = endMat.whiteScore - endMat.blackScore;
      const diffStart = startMat.whiteScore - startMat.blackScore;
      const delta = (diffNow - diffStart) * sign;
      const labelFor = (v) => (v >= 7.5 ? 'a queen' : v >= 4.5 ? 'a rook' : v >= 2.6 ? 'a piece' : v >= 1.6 ? 'two pawns' : 'a pawn');
      let outcome = '';
      const last = steps[steps.length - 1];
      if (last.res.isCheckmate && last.side === mover) outcome = `The line ends in checkmate for ${who}.`;
      else if (moverMates) outcome = `Stockfish sees a forced checkmate in ${Math.abs(mate)}.`;
      else if (delta >= 0.9) outcome = `By the end of this line ${who} has won ${labelFor(delta)}.`;
      else if (delta <= -0.9 && rel > -0.5) outcome = `This is a sacrifice: ${who} gives up ${labelFor(-delta)} along the way, but gets activity and the initiative in return.`;
      else outcome = 'Material stays about even, so the gain here is positional.';
      if (!moverMates && !last.res.isCheckmate) {
        if (rel >= 3) outcome += ' Position is winning.';
        else if (rel >= 1) outcome += ' Gives a clear edge.';
        else if (rel > -0.5) outcome += ' Keeps the balance.';
        else if (rel > -2) outcome += ' Best practical defense.';
        else outcome += ' Toughest defense in a difficult position.';
      }

      return {
        san: steps[0].res.san,
        idea,
        plan,
        line,
        outcome,
        text: `${idea} ${plan} ${outcome}`.trim()
      };
    } catch {
      return null;
    }
  }


  function removeSpectatorExplanation() {
    if (spectatorExplainHost) {
      spectatorExplainHost.remove();
      spectatorExplainHost = null;
    }
    spectatorExplainKey = '';
  }

  function removeSpectatorSwingAlert() {
    if (spectatorSwingTimer) {
      clearTimeout(spectatorSwingTimer);
      spectatorSwingTimer = null;
    }
    if (spectatorSwingHost) {
      spectatorSwingHost.remove();
      spectatorSwingHost = null;
    }
  }

  function showSpectatorSwingAlert(kind, title, detail, boardEl) {
    if (!document.body || !boardEl) return;
    removeSpectatorSwingAlert();
    const rect = boardEl.getBoundingClientRect();
    if (rect.width < 140 || rect.height < 140) return;

    const host = document.createElement('div');
    host.className = 'clgr-swing-host';
    host.setAttribute('data-clgr-ui', 'true');
    const topPx = Math.max(12, Math.round(rect.top + 8));
    const leftPx = Math.max(12, Math.round(rect.left + 8));
    host.style.cssText = `position:fixed;top:${topPx}px;left:${leftPx}px;z-index:9996;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;`;
    const shadow = host.attachShadow({ mode: 'open' });
    const isBlunder = kind === 'blunder';
    const accent = isBlunder ? '#fa412d' : '#e58f2a';
    const badgeText = isBlunder ? '??' : '?!';
    shadow.innerHTML = `
      <style>
        @keyframes swingIn { from { opacity:0; transform:translateY(-6px) scale(0.97); } to { opacity:1; transform:translateY(0) scale(1); } }
        .pill { display:inline-flex; align-items:center; gap:8px; padding:6px 10px; border-radius:10px; background:rgba(24,23,21,0.94); backdrop-filter:blur(12px); border:1px solid rgba(255,255,255,0.12); border-left:3px solid ${accent}; box-shadow:0 10px 26px rgba(0,0,0,0.52); color:#f3f2f0; font-size:12px; font-weight:700; animation:swingIn .18s ease-out; }
        .badge { display:inline-flex; align-items:center; justify-content:center; min-width:22px; height:20px; padding:0 5px; border-radius:6px; background:${accent}; color:#fff; font-size:11px; font-weight:900; }
        .sub { color:#b8b6b2; font-weight:600; font-size:11.5px; }
        .x { all:unset; cursor:pointer; color:#9a9895; font-size:14px; padding:0 3px; }
        .x:hover { color:#fff; }
      </style>
      <div class="pill">
        <span class="badge">${badgeText}</span>
        <span class="msg"></span>
        <span class="sub"></span>
        <button type="button" class="x" title="Dismiss">×</button>
      </div>
    `;
    shadow.querySelector('.msg').textContent = title;
    shadow.querySelector('.sub').textContent = detail;
    shadow.querySelector('.x').addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      removeSpectatorSwingAlert();
    });
    spectatorSwingHost = host;
    document.body.appendChild(host);
    spectatorSwingTimer = setTimeout(() => removeSpectatorSwingAlert(), 6500);
  }

  function evaluateSpectatorSwing(evalData, boardEl) {
    if (!evalData || !evalData.fen) return;
    if (!(evalData.done === true || (evalData.plyDepth || 0) >= 12)) return;
    const toEvalCp = (d) => {
      if (d.mate !== null && d.mate !== undefined && d.mate !== 0) {
        return d.mate > 0 ? 1500 : -1500;
      }
      return typeof d.cp === 'number' ? Math.max(-1200, Math.min(1200, d.cp)) : 0;
    };
    const curCp = toEvalCp(evalData);
    const curTurn = (evalData.fen.split(' ')[1] || 'w').toLowerCase();

    if (prevSpectatorSettledEval && prevSpectatorSettledEval.fen !== evalData.fen) {
      const prevTurn = (prevSpectatorSettledEval.fen.split(' ')[1] || 'w').toLowerCase();
      // Only compare consecutive plies (opposite sides to move)
      if (prevTurn !== curTurn) {
        const moverWasWhite = prevTurn === 'w';
        const prevCp = toEvalCp(prevSpectatorSettledEval);
        // Drop from the mover's perspective in pawns
        const moverDrop = ((moverWasWhite ? prevCp - curCp : curCp - prevCp) / 100);
        if (moverDrop >= 2.0) {
          const who = moverWasWhite ? 'White' : 'Black';
          const kind = moverDrop >= 3.0 ? 'blunder' : 'swing';
          const title = kind === 'blunder' ? `${who} blundered` : `${who} big swing`;
          const detail = `-${moverDrop.toFixed(1)} pawns`;
          showSpectatorSwingAlert(kind, title, detail, boardEl);
        }
      }
    }
    prevSpectatorSettledEval = { fen: evalData.fen, cp: evalData.cp, mate: evalData.mate };
  }

  function renderSpectatorExplanation(evalData, currentFen) {
    if (
      liveFeatureSettings.spectatorExplainMove === false ||
      !evalData ||
      evalData.fen !== currentFen ||
      !evalData.bestMoveUci ||
      !(evalData.done === true || (evalData.plyDepth || 0) >= 12)
    ) {
      if (
        !evalData ||
        evalData.fen !== currentFen ||
        !evalData.bestMoveUci ||
        liveFeatureSettings.spectatorExplainMove === false
      ) {
        removeSpectatorExplanation();
      }
      return;
    }
    const key = `${currentFen}|${evalData.bestMoveUci}|${(evalData.pvUci || []).slice(0, 6).join('')}|${Math.round((evalData.cp || 0) / 50)}|${evalData.mate ?? ''}`;
    if (key === spectatorExplainKey && spectatorExplainHost?.isConnected) return;
    const info = explainBestMoveText(currentFen, evalData.bestMoveUci, evalData);
    if (!info || !document.body) {
      removeSpectatorExplanation();
      return;
    }
    spectatorExplainKey = key;
    if (!spectatorExplainHost || !spectatorExplainHost.isConnected) {
      spectatorExplainHost?.remove();
      const host = document.createElement('div');
      host.className = 'clgr-explain-host';
      host.setAttribute('data-clgr-ui', 'true');
      const sbRect = document.querySelector('#sb, .nav-menu-area')?.getBoundingClientRect?.();
      const leftPx = sbRect && sbRect.right > 30 && sbRect.right < 260 ? Math.round(sbRect.right + 12) : 16;
      host.style.cssText =
        `position:fixed;left:${leftPx}px;bottom:16px;z-index:9994;width:346px;max-width:calc(100vw - ${leftPx + 16}px);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;`;
      const shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = `
        <style>
          @keyframes fadeUp { from { opacity:0; transform:translateY(6px); } to { opacity:1; transform:translateY(0); } }
          .card { padding:11px 13px; border-radius:12px; background:rgba(26,25,23,0.92); backdrop-filter:blur(14px); border:1px solid rgba(255,255,255,0.1); border-left:3px solid #81b64c; box-shadow:0 12px 32px rgba(0,0,0,0.48); color:#f3f2f0; font-size:12.5px; line-height:1.45; max-height:60vh; overflow:auto; animation:fadeUp .18s ease-out; }
          .card.min .body { display:none; }
          .head { display:flex; align-items:center; gap:7px; }
          .move-pill { padding:2px 8px; border-radius:999px; background:rgba(129,182,76,0.18); border:1px solid rgba(129,182,76,0.42); color:#a8de70; font-weight:800; font-size:12px; letter-spacing:.01em; }
          .title { font-weight:700; color:#d8d6d2; font-size:12px; }
          .eval { padding:1px 6px; border-radius:6px; background:rgba(255,255,255,0.07); color:#b4b2af; font-size:11px; font-weight:700; font-variant-numeric:tabular-nums; }
          .acts { margin-left:auto; display:inline-flex; align-items:center; gap:2px; }
          .ibtn { all:unset; cursor:pointer; width:20px; height:20px; border-radius:6px; display:inline-flex; align-items:center; justify-content:center; color:#9a9895; font-size:14px; line-height:1; transition:background-color .12s,color .12s; }
          .ibtn:hover { background:rgba(255,255,255,0.1); color:#fff; }
          .body { margin-top:8px; padding-top:8px; border-top:1px solid rgba(255,255,255,0.07); display:flex; flex-direction:column; gap:7px; }
          .lbl { display:block; font-size:9.5px; font-weight:800; letter-spacing:.07em; text-transform:uppercase; color:#8b8987; margin-bottom:2px; }
          .txt { color:#eceae6; }
          .line-pill { all:unset; display:block; width:100%; box-sizing:border-box; padding:6px 8px; border-radius:8px; background:rgba(255,255,255,0.045); border:1px solid rgba(255,255,255,0.07); font-family:ui-monospace,Consolas,Menlo,monospace; color:#d0cec9; font-size:11.5px; line-height:1.4; cursor:pointer; transition:border-color .12s,background-color .12s; }
          .line-pill:hover { border-color:rgba(129,182,76,0.45); background:rgba(129,182,76,0.08); }
          .outcome { font-size:12px; color:#b8b6b2; }
        </style>
        <div class="card">
          <div class="head">
            <span class="move-pill"></span>
            <span class="title">Why this move?</span>
            <span class="eval"></span>
            <span class="acts">
              <button type="button" class="ibtn min-btn" title="Collapse">−</button>
              <button type="button" class="ibtn x" title="Hide explanations">×</button>
            </span>
          </div>
          <div class="body"></div>
        </div>
      `;
      const cardEl = shadow.querySelector('.card');
      const minBtn = shadow.querySelector('.min-btn');
      minBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const isMin = cardEl.classList.toggle('min');
        minBtn.textContent = isMin ? '+' : '−';
        minBtn.title = isMin ? 'Expand' : 'Collapse';
      });
      shadow.querySelector('.x').addEventListener('click', async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        liveFeatureSettings.spectatorExplainMove = false;
        removeSpectatorExplanation();
        try {
          const stored = await chrome.storage.local.get(['reviewSettings']);
          await chrome.storage.local.set({
            reviewSettings: { ...(stored?.reviewSettings || {}), spectatorExplainMove: false }
          });
        } catch {}
      });
      spectatorExplainHost = host;
      document.body.appendChild(host);
    }
    const sh = spectatorExplainHost.shadowRoot;
    sh.querySelector('.move-pill').textContent = info.san;
    const evalEl = sh.querySelector('.eval');
    if (evalEl) {
      if (evalData.mate !== null && evalData.mate !== undefined && evalData.mate !== 0) {
        evalEl.textContent = `${evalData.mate > 0 ? '+' : '-'}M${Math.abs(evalData.mate)}`;
      } else if (typeof evalData.cp === 'number') {
        const pawns = evalData.cp / 100;
        evalEl.textContent = `${pawns >= 0 ? '+' : ''}${pawns.toFixed(1)}`;
      } else {
        evalEl.textContent = '';
      }
      evalEl.style.display = evalEl.textContent ? 'inline-block' : 'none';
    }
    const bodyEl = sh.querySelector('.body');
    bodyEl.replaceChildren();
    const addSection = (label, text, kind) => {
      if (!text) return;
      const sec = document.createElement('div');
      const lb = document.createElement('span');
      lb.className = 'lbl';
      lb.textContent = label;
      sec.append(lb);
      if (kind === 'line') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'line-pill';
        btn.title = 'Click to copy line';
        btn.textContent = text;
        btn.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(text);
            btn.textContent = '✓ Copied line';
            setTimeout(() => { btn.textContent = text; }, 1100);
          } catch {}
        });
        sec.append(btn);
      } else {
        const tx = document.createElement('span');
        tx.className = kind === 'outcome' ? 'outcome' : 'txt';
        tx.textContent = text;
        sec.append(tx);
      }
      bodyEl.append(sec);
    };
    addSection('Idea', info.idea);
    addSection('Plan', info.plan);
    addSection('Expected line', info.line, 'line');
    addSection('Outcome', info.outcome, 'outcome');
  }

  function findPrimaryBoardElement() {
    const directBoards = Array.from(
      document.querySelectorAll('wc-chess-board, chess-board, #board-single, #board-layout-chessboard .board')
    );
    const wrapperBoards = Array.from(
      document.querySelectorAll('.board-layout-chessboard, #board-layout-chessboard, .board')
    );
    const pickLargestSquare = (list) => {
      let best = null;
      let bestArea = 0;
      for (const el of list) {
        if (!isVisible(el)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 150 || rect.height < 150) continue;
        if (Math.abs(rect.width - rect.height) > 64) continue;
        const area = rect.width * rect.height;
        if (area > bestArea) {
          bestArea = area;
          best = el;
        }
      }
      return best;
    };

    const bestDirect = pickLargestSquare(directBoards);
    if (bestDirect) return bestDirect;

    const bestWrapper = pickLargestSquare(wrapperBoards);
    if (bestWrapper) return bestWrapper;

    // Aspect-ratio fallback for responsive/non-uniform containers on spectator routes
    let best = null;
    let bestArea = 0;
    const fallbackCandidates = Array.from(
      document.querySelectorAll('wc-chess-board, chess-board, #board-single, #board-layout-chessboard')
    );
    for (const el of fallbackCandidates) {
      if (!isVisible(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 150 || rect.height < 150) continue;
      const ratio = rect.width / rect.height;
      if (ratio < 0.75 || ratio > 1.35) continue;
      const area = rect.width * rect.height;
      if (area > bestArea) {
        bestArea = area;
        best = el;
      }
    }
    return best;
  }

  function extractFenFromChessComBoardDom(boardEl) {
    if (!boardEl) return null;
    let pieceNodes = boardEl.querySelectorAll('.piece');
    if ((!pieceNodes || pieceNodes.length === 0) && boardEl.shadowRoot) {
      pieceNodes = boardEl.shadowRoot.querySelectorAll('.piece');
    }
    if (!pieceNodes || pieceNodes.length === 0) return null;

    const grid = Array.from({ length: 8 }, () => Array(8).fill(null));
    let count = 0;
    for (const node of pieceNodes) {
      if (node.classList.contains('dragging')) continue;
      const cls = node.className || '';
      const pm = cls.match(/\b([wb])([pnbrqk])\b/i);
      const sm = cls.match(/\bsquare-(\d)(\d)\b/i);
      if (!pm || !sm) continue;
      const color = pm[1].toLowerCase();
      const type = pm[2].toLowerCase();
      const file = parseInt(sm[1], 10) - 1;
      const rank = 8 - parseInt(sm[2], 10);
      if (file >= 0 && file < 8 && rank >= 0 && rank < 8) {
        grid[rank][file] = color === 'w' ? type.toUpperCase() : type;
        count++;
      }
    }
    if (count < 2) return null;

    const rows = grid.map((row) => {
      let out = '';
      let empty = 0;
      for (const cell of row) {
        if (!cell) {
          empty++;
        } else {
          if (empty > 0) {
            out += empty;
            empty = 0;
          }
          out += cell;
        }
      }
      if (empty > 0) out += empty;
      return out;
    });

    const placement = rows.join('/');
    const domMoves = extractMovesFromDom();
    const ChessGameCtor = ChessLib && ChessLib.ChessGame;
    if (domMoves.length > 0 && typeof ChessGameCtor === 'function') {
      try {
        const g = new ChessGameCtor();
        let ok = true;
        for (const san of domMoves) {
          if (!g.move(san)) {
            ok = false;
            break;
          }
        }
        if (ok && g.getFen().split(' ')[0] === placement) {
          return g.getFen();
        }
      } catch {}
    }

    let castling = '';
    if (grid[7][4] === 'K') {
      if (grid[7][7] === 'R') castling += 'K';
      if (grid[7][0] === 'R') castling += 'Q';
    }
    if (grid[0][4] === 'k') {
      if (grid[0][7] === 'r') castling += 'k';
      if (grid[0][0] === 'r') castling += 'q';
    }
    const turn = domMoves.length % 2 === 1 ? 'b' : 'w';
    return `${placement} ${turn} ${castling || '-'} - 0 ${Math.floor(domMoves.length / 2) + 1}`;
  }

  function hasVisibleNativeEvalBar(boardEl = null) {
    const candidates = document.querySelectorAll(
      '.evaluation-bar-component, .eval-bar-component, [data-cy="evaluation-bar"]'
    );
    const boardRect = boardEl && typeof boardEl.getBoundingClientRect === 'function'
      ? boardEl.getBoundingClientRect()
      : null;
    for (const el of candidates) {
      if (!isVisible(el)) continue;
      if (el.classList.contains('evaluation-bar-disabled') || el.closest('[hidden], .hidden')) continue;
      if (typeof window !== 'undefined' && window.getComputedStyle) {
        const cs = window.getComputedStyle(el);
        if (cs.opacity === '0' || cs.visibility === 'hidden' || cs.display === 'none') continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 120) continue;
      if (boardRect && boardRect.width >= 140 && boardRect.height >= 140) {
        const overlapsVert = rect.bottom > boardRect.top + 10 && rect.top < boardRect.bottom - 10;
        const nearBoard =
          Math.abs(rect.right - boardRect.left) <= 120 ||
          Math.abs(rect.left - boardRect.right) <= 120 ||
          (rect.left >= boardRect.left - 120 && rect.right <= boardRect.right + 120);
        if (!overlapsVert || !nearBoard) continue;
      }
      const fillChild = el.querySelector(
        '.evaluation-bar-white, .evaluation-bar-black, .evaluation-bar-fill, [class*="fill"]'
      );
      if (fillChild && isVisible(fillChild)) {
        return true;
      }
    }
    return false;
  }

  function isVisibleLoggedOutUi() {
    const loginBtn = document.querySelector(
      '#sb a[href*="/login"], a[href*="/login_and_go"], .nav-action-login, [data-cy="nav-login"]'
    );
    return Boolean(loginBtn && isVisible(loginBtn));
  }

  function detectLoggedInUserFallback() {
    const cacheUser = (name) => {
      const cleaned = typeof name === 'string' ? name.trim() : '';
      if (!cleaned) return null;
      const changed = cachedStoredChessComUser !== cleaned;
      cachedStoredChessComUser = cleaned;
      try {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem('clgr_logged_in_user', cleaned);
        }
      } catch {}
      if (changed) {
        try {
          if (typeof chrome !== 'undefined' && chrome.storage?.local) {
            chrome.storage.local.set({ clgrLoggedInUser: cleaned }).catch(() => {});
          }
        } catch {}
      }
      return cleaned;
    };

    if (isVisibleLoggedOutUi()) {
      const hadCached = Boolean(cachedStoredChessComUser);
      cachedStoredChessComUser = null;
      try { sessionStorage?.removeItem('clgr_logged_in_user'); } catch {}
      if (hadCached) {
        try {
          if (typeof chrome !== 'undefined' && chrome.storage?.local) {
            chrome.storage.local.remove('clgrLoggedInUser').catch(() => {});
          }
        } catch {}
      }
      return null;
    }

    if (latestMainWorldState?.loggedInUser) return cacheUser(latestMainWorldState.loggedInUser);
    const dataAttr =
      document.documentElement?.getAttribute('data-username') ||
      document.body?.getAttribute('data-username') ||
      document.querySelector('meta[name="username"]')?.getAttribute('content');
    if (dataAttr && dataAttr.trim()) return cacheUser(dataAttr.trim());

    const navLink = document.querySelector(
      '[data-user-activity-key][data-username], #notifications-request[data-username], #sb a[href*="/member/"], .nav-menu-area a[href*="/member/"], a[data-nav-link="profile"][href*="/member/"], [data-test-element="sidebar-profile-link"][href*="/member/"], a[data-test-element="user-profile-link"][href*="/member/"], .nav-action-user a[href*="/member/"], .nav-user-popover a[href*="/member/"], [data-test-element="user-popover-username"], .nav-user-component [data-username], header a[href*="/member/"], a.home-username-link[href*="/member/"]'
    );
    if (navLink) {
      const attr = navLink.getAttribute('data-username');
      if (attr && attr.trim()) return cacheUser(attr.trim());
      const m = (navLink.getAttribute('href') || '').match(/\/member\/([^/?#]+)/i);
      if (m && m[1]) return cacheUser(decodeURIComponent(m[1]).trim());
      if (navLink.getAttribute('data-test-element') === 'user-popover-username') {
        const textName = (navLink.textContent || '').trim();
        if (textName) return cacheUser(textName);
      }
    }

    try {
      const cached = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('clgr_logged_in_user') : null;
      if (cached && cached.trim()) return cached.trim();
    } catch {}
    if (cachedStoredChessComUser && cachedStoredChessComUser.trim()) {
      return cachedStoredChessComUser.trim();
    }
    return null;
  }

  function detectIsWatchTabActive() {
    if (
      document.querySelector(
        '[data-tab="watch"].tabs-active, [data-tab="watch"].active, [data-tab="watch"][aria-selected="true"], [data-cy="watch-tab"].tabs-active, [data-cy="watch-tab"][aria-selected="true"], .watch-games-component, .spectator-component'
      )
    ) {
      return true;
    }
    const activeTabs = document.querySelectorAll(
      '#board-layout-sidebar .tabs-active, #board-layout-sidebar .cc-tab-item-active, #board-layout-sidebar [role="tab"][aria-selected="true"], .sidebar-component .tabs-active, .sidebar-component .cc-tab-item-active, .sidebar-component [role="tab"][aria-selected="true"], .board-layout-sidebar .tabs-active, .board-layout-sidebar .cc-tab-item-active, .board-layout-sidebar [role="tab"][aria-selected="true"]'
    );
    for (const tab of activeTabs) {
      if (!isVisible(tab)) continue;
      const label = (tab.textContent || '').trim();
      if (/^(watch|events|tv)$/i.test(label)) return true;
    }
    return false;
  }

  function checkCurrentPageSpectatorGate() {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return { allowed: false, reason: 'No DOM.', fen: null, boardEl: null, isFlipped: false, isWatchTabActive: false };
    }
    const boardEl = findPrimaryBoardElement();
    const isFlipped =
      Boolean(latestMainWorldState?.isFlipped) ||
      Boolean(boardEl?.classList?.contains('flipped')) ||
      boardEl?.getAttribute?.('flipped') === 'true';
    const fen = latestMainWorldState?.currentFen || extractFenFromChessComBoardDom(boardEl);
    const players = boardEl ? extractPlayerMetadata(isFlipped) : { white: {}, black: {} };
    const pageState = inspectPageGameState();
    const isGameOver =
      Boolean(pageState.hasGameOverModal) ||
      Boolean(pageState.mainWorldGameOver) ||
      Boolean(pageState.callbackGameOver) ||
      Boolean(pageState.result && TERMINAL_RESULT_REGEX.test(pageState.result));
    const moveCount =
      (Array.isArray(latestMainWorldState?.controllerMoves) && latestMainWorldState.controllerMoves.length) ||
      extractMovesFromDom().length;

    const isWatchTabActive = detectIsWatchTabActive();
    const spectatorEls = Array.from(
      document.querySelectorAll(
        '.spectator-component, [data-cy="spectator-chat"], .game-spectator-component, .game-observers-component, .observers-list-component, [class*="observer" i], [class*="spectator" i], [data-cy*="spectator" i], .watch-games-component, .events-game-component, .broadcast-component'
      )
    );
    const hasScopedSpectatorDom = spectatorEls.some(
      (el) => !el.closest('#sb, .nav-menu-area, [data-cy="nav-menu"], [data-clgr-ui="true"]')
    );
    const hasSpectatorSidebarTabs = !pageState.hasLiveControls && Array.from(
      document.querySelectorAll(
        '#board-layout-sidebar [data-tab="watch"], #board-layout-sidebar [data-tab="newGame"], #board-layout-sidebar [data-cy="new-game-tab"], #board-layout-sidebar [data-cy="watch-tab"], .sidebar-component [data-tab="watch"], .sidebar-component [data-tab="newGame"], .sidebar-component [data-cy="new-game-tab"], .sidebar-component [data-cy="watch-tab"], .board-layout-sidebar [data-tab="watch"], .board-layout-sidebar [data-tab="newGame"], .board-layout-sidebar [data-cy="new-game-tab"], .board-layout-sidebar [data-cy="watch-tab"]'
      )
    ).some((el) => isVisible(el));
    const hasSpectatorReferrer = !pageState.hasLiveControls && Boolean(
      typeof document.referrer === 'string' &&
      /^https:\/\/([^/]+\.)?chess\.com\/(watch|tv|events|live|member|tournament|tournaments)(\/|$)/i.test(document.referrer)
    );
    const hasExplicitSpectatorSignal = Boolean(
      latestMainWorldState?.isReadOnly === true ||
      hasScopedSpectatorDom ||
      hasSpectatorSidebarTabs ||
      hasSpectatorReferrer
    );

    const pathname = window.location.pathname;
    const isLoggedOut = isVisibleLoggedOutUi();
    const gate = validateSpectatorEvalAllowed({
      spectatorEvalBarEnabled: liveFeatureSettings.spectatorEvalBar !== false,
      pathname,
      hasBoard: Boolean(boardEl),
      fen,
      hasLivePlayerControls: pageState.hasLiveControls,
      isGameOver,
      moveCount,
      gameMode: latestMainWorldState?.gameMode || null,
      hasExplicitSpectatorSignal,
      isWatchTabActive,
      loggedInUser: detectLoggedInUserFallback(),
      isLoggedOut,
      whiteUsername: players.white?.username || '',
      blackUsername: players.black?.username || '',
      hasNativeEvalBar: hasVisibleNativeEvalBar(boardEl)
    });

    const effectiveWatchTabActive =
      isWatchTabActive || (gate.allowed && /^\/play\/online(\/|$)/i.test(pathname));

    return {
      ...gate,
      fen,
      boardEl,
      isFlipped,
      isWatchTabActive: effectiveWatchTabActive
    };
  }

  function evalToWhiteWinRatio(cp, mate, wdl) {
    if (mate !== null && mate !== undefined) {
      if (mate > 0) return 1.0;
      if (mate < 0) return 0.0;
      return (cp || 0) >= 0 ? 1.0 : 0.0;
    }
    const clamped = Math.max(-2000, Math.min(2000, cp || 0));
    const sig = 1 / (1 + Math.exp(-0.00368208 * clamped));
    if (Array.isArray(wdl) && wdl.length === 3) {
      const tot = wdl[0] + wdl[1] + wdl[2];
      if (tot > 0) {
        const sfEp = (wdl[0] + 0.5 * wdl[1]) / tot;
        return 0.30 * sfEp + 0.70 * sig;
      }
    }
    return sig;
  }

  function formatSpectatorScore(cp, mate) {
    if (mate !== null && mate !== undefined) {
      if (mate === 0) return (cp || 0) >= 0 ? '1-0' : '0-1';
      return `M${Math.abs(mate)}`;
    }
    const pawns = Math.abs((cp || 0) / 100);
    if (pawns < 0.05) return '0.0';
    return pawns >= 10 ? pawns.toFixed(0) : pawns.toFixed(1);
  }

  const EVAL_DEPTH_CHOICES = [
    { val: 8, label: 'd8 · 8m' },
    { val: 12, label: 'd12 · 12m' },
    { val: 14, label: 'd14 · 14m' },
    { val: 18, label: 'd18 · 18m' },
    { val: 'infinite', label: '∞ Unlimited' }
  ];

  function normalizeContentEvalBarDepth(settingsObj) {
    const raw = settingsObj?.evalBarDepth;
    if (raw === 'infinite' || raw === 'unlimited' || raw === 0 || raw === '0') {
      return 'infinite';
    }
    const parsed = parseInt(raw, 10);
    if (settingsObj?.depthUnit === 'moves' && [8, 12, 14, 18].includes(parsed)) {
      return parsed;
    }
    return 18;
  }

  async function setSpectatorDepthPreference(nextDepth) {
    liveFeatureSettings.evalBarDepth = nextDepth;
    lastSpectatorFenSent = null;
    lastSpectatorDepthSent = null;
    if (spectatorShadowEls) {
      spectatorShadowEls.menu.classList.add('hidden');
      spectatorShadowEls.menuBtns.forEach((b) => {
        b.classList.toggle('active', String(b.dataset.depth) === String(nextDepth));
      });
    }
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        const stored = await chrome.storage.local.get(['reviewSettings']);
        await chrome.storage.local.set({
          reviewSettings: {
            ...(stored?.reviewSettings || {}),
            evalBarDepth: nextDepth,
            depthUnit: 'moves'
          }
        });
      }
    } catch {}
    syncSpectatorEvalBar();
  }

  function ensureSpectatorEvalBarDom() {
    if (spectatorEvalHost && spectatorEvalHost.isConnected && spectatorShadowEls) {
      return spectatorShadowEls;
    }
    if (spectatorEvalHost) spectatorEvalHost.remove();

    const host = document.createElement('div');
    host.className = 'clgr-spectator-eval-host';
    host.setAttribute('data-clgr-ui', 'true');
    host.setAttribute('data-clgr-spectator-eval', 'true');
    host.style.setProperty('position', 'fixed', 'important');
    host.style.setProperty('z-index', '9990', 'important');
    host.style.setProperty('margin', '0', 'important');
    host.style.setProperty('padding', '0', 'important');
    host.style.setProperty('border', 'none', 'important');
    host.style.setProperty('background', 'transparent', 'important');
    host.style.setProperty('box-sizing', 'border-box', 'important');
    host.style.setProperty('overflow', 'visible', 'important');
    host.style.setProperty('pointer-events', 'auto', 'important');

    const curDepthStr = String(liveFeatureSettings.evalBarDepth ?? 18);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          display: block;
          width: 100%;
          height: 100%;
          overflow: visible;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
        }
        .root {
          position: relative;
          width: 100%;
          height: 100%;
          overflow: visible;
        }
        .depth-chip {
          all: unset;
          position: absolute;
          top: -19px;
          left: 50%;
          transform: translateX(-50%);
          min-width: 100%;
          height: 15px;
          padding: 0 3px;
          box-sizing: border-box;
          border-radius: 3px;
          background: #262421;
          border: 1px solid rgba(255, 255, 255, 0.12);
          color: #bab8b5;
          font-size: 9px;
          font-weight: 800;
          font-variant-numeric: tabular-nums;
          line-height: 1;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 2px;
          white-space: nowrap;
          cursor: pointer;
          user-select: none;
          z-index: 4;
          transition: background-color 0.12s ease, color 0.12s ease, border-color 0.12s ease;
        }
        .depth-chip:hover {
          background: #36332f;
          color: #ffffff;
          border-color: #81b64c;
        }
        .depth-chip.thinking {
          color: #95cc5c;
          border-color: rgba(129, 182, 76, 0.55);
        }
        .depth-menu {
          position: absolute;
          top: 0;
          left: calc(100% + 6px);
          background: rgba(33, 31, 28, 0.96);
          backdrop-filter: blur(8px);
          border: 1px solid rgba(255, 255, 255, 0.12);
          border-radius: 8px;
          padding: 4px;
          display: flex;
          flex-direction: column;
          gap: 2px;
          min-width: 96px;
          box-shadow: 0 10px 26px rgba(0, 0, 0, 0.56);
          z-index: 30;
        }
        .depth-menu.hidden {
          display: none;
        }
        .depth-opt {
          all: unset;
          padding: 4px 8px;
          border-radius: 4px;
          font-size: 11px;
          font-weight: 700;
          color: #d6d4d0;
          cursor: pointer;
          white-space: nowrap;
        }
        .depth-opt:hover {
          background: rgba(255, 255, 255, 0.08);
          color: #ffffff;
        }
        .depth-opt.active {
          background: #81b64c;
          color: #ffffff;
        }
        .menu-sep {
          height: 1px;
          background: rgba(255, 255, 255, 0.1);
          margin: 2px 0;
        }
        .best-toggle {
          all: unset;
          padding: 4px 8px;
          border-radius: 4px;
          font-size: 10.5px;
          font-weight: 700;
          color: #95cc5c;
          cursor: pointer;
          white-space: nowrap;
        }
        .best-toggle.off {
          color: #9e9c99;
        }
        .best-toggle:hover {
          background: rgba(255, 255, 255, 0.08);
        }
        .bar {
          position: relative;
          width: 100%;
          height: 100%;
          border-radius: 3px;
          overflow: hidden;
          background: #403d39;
          box-shadow: 0 2px 10px rgba(0, 0, 0, 0.38);
          display: flex;
          flex-direction: column;
          user-select: none;
          cursor: pointer;
        }
        .fill-top {
          width: 100%;
          height: 50%;
          flex-shrink: 0;
          background: #403d39;
          transition: height 0.34s cubic-bezier(0.22, 1, 0.36, 1), background-color 0.15s ease;
        }
        .fill-bottom {
          width: 100%;
          flex: 1;
          background: #ffffff;
          transition: background-color 0.15s ease;
        }
        .score {
          position: absolute;
          left: 0;
          right: 0;
          text-align: center;
          font-size: 9.5px;
          font-weight: 800;
          line-height: 1.1;
          letter-spacing: -0.02em;
          pointer-events: none;
          padding: 0 1px;
        }
        .score-top {
          top: 5px;
          color: #ffffff;
        }
        .score-bottom {
          bottom: 5px;
          color: #403d39;
        }
      </style>
      <div class="root">
        <button type="button" class="depth-chip" title="Click to set Eval Bar depth">d--</button>
        <div class="depth-menu hidden">
          ${EVAL_DEPTH_CHOICES.map(
            (c) =>
              `<button type="button" class="depth-opt${String(c.val) === curDepthStr ? ' active' : ''}" data-depth="${c.val}">${c.label}</button>`
          ).join('')}
          <div class="menu-sep"></div>
          <button type="button" class="best-toggle${liveFeatureSettings.spectatorShowBestMove === false ? ' off' : ''}">
            ${liveFeatureSettings.spectatorShowBestMove === false ? '○ Best Move' : '✓ Best Move'}
          </button>
          <div class="menu-sep"></div>
          <button type="button" class="depth-opt copy-fen-btn">Copy FEN</button>
          <button type="button" class="depth-opt copy-pgn-btn">Copy PGN</button>
        </div>
        <div class="bar" title="Click to set depth">
          <div class="fill-top"></div>
          <div class="fill-bottom"></div>
          <span class="score score-top"></span>
          <span class="score score-bottom">0.0</span>
        </div>
      </div>
    `;

    const chip = shadow.querySelector('.depth-chip');
    const menu = shadow.querySelector('.depth-menu');
    const bar = shadow.querySelector('.bar');
    const menuBtns = Array.from(shadow.querySelectorAll('.depth-opt[data-depth]'));
    const bestToggleBtn = shadow.querySelector('.best-toggle');
    const copyFenBtn = shadow.querySelector('.copy-fen-btn');
    const copyPgnBtn = shadow.querySelector('.copy-pgn-btn');

    const toggleMenu = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      menu.classList.toggle('hidden');
    };
    chip.addEventListener('click', toggleMenu);
    bar.addEventListener('click', toggleMenu);

    if (bestToggleBtn) {
      bestToggleBtn.addEventListener('click', async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const nextVal = liveFeatureSettings.spectatorShowBestMove === false;
        liveFeatureSettings.spectatorShowBestMove = nextVal;
        bestToggleBtn.classList.toggle('off', !nextVal);
        bestToggleBtn.textContent = nextVal ? '✓ Best Move' : '○ Best Move';
        menu.classList.add('hidden');
        try {
          if (typeof chrome !== 'undefined' && chrome.storage?.local) {
            const stored = await chrome.storage.local.get(['reviewSettings']);
            await chrome.storage.local.set({
              reviewSettings: {
                ...(stored?.reviewSettings || {}),
                spectatorShowBestMove: nextVal
              }
            });
          }
        } catch {}
        syncSpectatorEvalBar();
      });
    }

    const copyWithFeedback = async (btn, text, fallbackLabel) => {
      if (!btn) return;
      if (!text) {
        btn.textContent = 'Unavailable';
        setTimeout(() => { btn.textContent = fallbackLabel; }, 1100);
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = '✓ Copied';
      } catch {
        btn.textContent = 'Copy failed';
      }
      setTimeout(() => { btn.textContent = fallbackLabel; }, 1100);
    };

    if (copyFenBtn) {
      copyFenBtn.addEventListener('click', async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const check = checkCurrentPageSpectatorGate();
        await copyWithFeedback(copyFenBtn, check?.fen || latestMainWorldState?.currentFen || '', 'Copy FEN');
      });
    }

    if (copyPgnBtn) {
      copyPgnBtn.addEventListener('click', async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const rawPgn =
          (typeof latestMainWorldState?.pgn === 'string' && latestMainWorldState.pgn.trim()) ||
          collectFinishedGamePayload()?.payload?.pgn ||
          '';
        await copyWithFeedback(copyPgnBtn, rawPgn, 'Copy PGN');
      });
    }

    for (const btn of menuBtns) {
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const raw = btn.dataset.depth;
        const parsed = raw === 'infinite' ? 'infinite' : (parseInt(raw, 10) || 18);
        setSpectatorDepthPreference(parsed);
      });
    }

    document.body.appendChild(host);
    spectatorEvalHost = host;
    spectatorShadowEls = {
      bar,
      chip,
      menu,
      menuBtns,
      bestToggleBtn,
      fillTop: shadow.querySelector('.fill-top'),
      fillBottom: shadow.querySelector('.fill-bottom'),
      scoreTop: shadow.querySelector('.score-top'),
      scoreBottom: shadow.querySelector('.score-bottom')
    };
    return spectatorShadowEls;
  }

  let shiftedBoardContainer = null;

  function clearShiftedBoardMargin() {
    if (shiftedBoardContainer) {
      shiftedBoardContainer.style.removeProperty('margin-left');
      shiftedBoardContainer = null;
    }
  }

  function positionSpectatorEvalBar(boardEl) {
    if (!spectatorEvalHost || !boardEl) return;
    let rect = boardEl.getBoundingClientRect();
    if (rect.width < 140 || rect.height < 140 || rect.bottom < 0 || rect.top > window.innerHeight) {
      spectatorEvalHost.style.setProperty('display', 'none', 'important');
      return;
    }

    let minLeft = 4;
    const sb = document.querySelector('#sb, .nav-menu-area, [data-cy="nav-menu"]');
    if (sb && isVisible(sb)) {
      const sbRect = sb.getBoundingClientRect();
      if (sbRect.left <= 10 && sbRect.right < rect.left) {
        minLeft = Math.round(sbRect.right + 4);
      }
    }

    let availGap = rect.left - minLeft;
    // If the board sits flush against Chess.com's left sidebar (<28px), add a clean 28px left gutter so rank numbers 1-8 are never covered
    if (availGap < 28) {
      const shiftTarget = boardEl.closest('#board-layout-main, .board-layout-main, #board-layout-chessboard') || boardEl;
      if (shiftTarget && shiftedBoardContainer !== shiftTarget) {
        clearShiftedBoardMargin();
        shiftTarget.style.setProperty('margin-left', '28px', 'important');
        shiftedBoardContainer = shiftTarget;
        rect = boardEl.getBoundingClientRect();
        availGap = rect.left - minLeft;
      }
    } else if (shiftedBoardContainer && availGap >= 56) {
      clearShiftedBoardMargin();
      rect = boardEl.getBoundingClientRect();
      availGap = rect.left - minLeft;
    }

    const barWidth = availGap >= 30 ? 26 : 22;
    const leftPos = Math.max(minLeft, Math.round(rect.left - barWidth - 6));

    spectatorEvalHost.style.setProperty('display', 'block', 'important');
    spectatorEvalHost.style.setProperty('left', `${leftPos}px`, 'important');
    spectatorEvalHost.style.setProperty('top', `${Math.round(rect.top)}px`, 'important');
    spectatorEvalHost.style.setProperty('width', `${barWidth}px`, 'important');
    spectatorEvalHost.style.setProperty('height', `${Math.round(rect.height)}px`, 'important');
  }

  function renderSpectatorEvalVisuals(evalData, isFlipped) {
    const els = ensureSpectatorEvalBarDom();
    const cp = evalData ? evalData.cp : 0;
    const mate = evalData ? evalData.mate : null;
    const wdl = evalData ? evalData.wdl : null;

    const isForcedMate = mate !== null && mate !== undefined;
    const whiteLeading = isForcedMate ? (mate > 0 || (mate === 0 && (cp || 0) >= 0)) : (cp || 0) >= 0;
    const whitePct = isForcedMate
      ? (whiteLeading ? 100 : 0)
      : Math.max(4, Math.min(96, evalToWhiteWinRatio(cp, mate, wdl) * 100));
    const blackPct = 100 - whitePct;
    const label = formatSpectatorScore(cp, mate);

    if (!isFlipped) {
      els.fillTop.style.height = `${blackPct}%`;
      els.fillTop.style.background = '#403d39';
      els.fillBottom.style.background = '#ffffff';
      els.scoreTop.textContent = !whiteLeading ? label : '';
      els.scoreBottom.textContent = whiteLeading ? label : '';
      els.scoreTop.style.color = '#ffffff';
      els.scoreBottom.style.color = '#403d39';
    } else {
      els.fillTop.style.height = `${whitePct}%`;
      els.fillTop.style.background = '#ffffff';
      els.fillBottom.style.background = '#403d39';
      els.scoreTop.textContent = whiteLeading ? label : '';
      els.scoreBottom.textContent = !whiteLeading ? label : '';
      els.scoreTop.style.color = '#403d39';
      els.scoreBottom.style.color = '#ffffff';
    }

    const isUnlimited = liveFeatureSettings.evalBarDepth === 'infinite';
    const curD = evalData?.depth || 0;
    const isTerminalDone = Boolean(evalData && evalData.done && curD === 0 && (evalData.plyDepth || 0) === 0);
    if (els.chip) {
      if (!evalData || (curD === 0 && !evalData.done)) {
        els.chip.textContent = 'd..';
        els.chip.classList.add('thinking');
      } else if (isTerminalDone) {
        els.chip.textContent = mate === 0 ? '#' : 'end';
        els.chip.classList.remove('thinking');
      } else {
        els.chip.textContent = isUnlimited ? `d${curD}·∞` : `d${curD}`;
        els.chip.classList.toggle('thinking', !evalData.done);
      }
    }

    if (evalData && els.bar) {
      const signPrefix = mate === null && (cp || 0) > 0 ? '+' : mate === null && (cp || 0) < 0 ? '-' : '';
      const moveHint =
        liveFeatureSettings.spectatorShowBestMove !== false && evalData.bestMoveSan
          ? ` · Best: ${evalData.bestMoveSan}`
          : '';
      const plyHint = evalData.plyDepth ? `, ${evalData.plyDepth}p` : '';
      let wdlHint = '';
      if (Array.isArray(wdl) && wdl.length === 3) {
        const tot = wdl[0] + wdl[1] + wdl[2];
        if (tot > 0) {
          wdlHint = ` · WDL ${Math.round((wdl[0] / tot) * 100)}%/${Math.round((wdl[1] / tot) * 100)}%/${Math.round((wdl[2] / tot) * 100)}%`;
        }
      }
      els.bar.title = `Stockfish 19 Lite (d${curD}${isUnlimited ? '/∞' : ''} · ${curD} moves${plyHint}) · ${signPrefix}${label}${wdlHint}${moveHint} (Click to set depth)`;
    }
  }

  function unmountSpectatorEvalBar() {
    removeSpectatorExplanation();
    removeSpectatorSwingAlert();
    prevSpectatorSettledEval = null;
    clearShiftedBoardMargin();
    if (spectatorResizeObserver) {
      spectatorResizeObserver.disconnect();
      spectatorResizeObserver = null;
    }
    spectatorObservedBoard = null;
    if (spectatorEvalHost) {
      spectatorEvalHost.remove();
      spectatorEvalHost = null;
      spectatorShadowEls = null;
    }
    if (spectatorBoardOverlayHost) {
      spectatorBoardOverlayHost.remove();
      spectatorBoardOverlayHost = null;
      spectatorOverlaySvg = null;
    }
    if (lastSpectatorFenSent !== null || lastSpectatorDepthSent !== null) {
      lastSpectatorFenSent = null;
      lastSpectatorDepthSent = null;
      latestSpectatorEval = null;
      activeSpectatorReqId++;
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        chrome.runtime.sendMessage({ type: 'STOP_SPECTATOR_EVAL' }).catch(() => {});
      }
    }
  }

  function stopAutoWatchSpectator() {
    if (autoWatchInitialTimer) {
      clearTimeout(autoWatchInitialTimer);
      autoWatchInitialTimer = null;
    }
    if (autoWatchPollTimer) {
      clearInterval(autoWatchPollTimer);
      autoWatchPollTimer = null;
    }
    autoWatchPollCount = 0;
    autoWatchPollInFlight = false;
    if (autoWatchHost) {
      autoWatchHost.remove();
      autoWatchHost = null;
    }
  }

  function getCurrentSpectatedGameId() {
    const m = window.location.pathname.match(/\/(?:game\/(?:live\/)?|live\/game\/)(\d+)/i);
    if (m && m[1]) return m[1];
    const refId = String(detectChessComGameRef()?.id || '').trim();
    return /^\d{5,}$/.test(refId) ? refId : null;
  }

  /**
   * Extracts a player's active live numeric game ID from Chess.com's
   * `/service/presence/users?ids=<uuid>` JSON payload.
   */
  function findNextGameIdInPresence(data, currentGameId) {
    const users = data && Array.isArray(data.users) ? data.users : null;
    if (!users) return null;
    const currentStr = currentGameId != null ? String(currentGameId) : '';
    for (const user of users) {
      const games = user?.activityContext?.games;
      if (!Array.isArray(games)) continue;
      for (const game of games) {
        const rawId = game?.numericId != null ? String(game.numericId).trim() : '';
        if (/^\d{5,}$/.test(rawId) && rawId !== currentStr) {
          return rawId;
        }
      }
    }
    return null;
  }

  /**
   * Fallback extractor for `/service/gamelist/top` JSON array: finds an
   * in-progress game containing `username` with a different `legacyId`.
   */
  function findLiveGameIdInGamelist(games, username, currentGameId) {
    if (!Array.isArray(games) || !username) return null;
    const targetLower = String(username).trim().toLowerCase();
    if (!targetLower) return null;
    const currentStr = currentGameId != null ? String(currentGameId) : '';
    for (const game of games) {
      const legacyId = game?.legacyId != null ? String(game.legacyId).trim() : '';
      if (!/^\d{5,}$/.test(legacyId) || legacyId === currentStr) continue;
      const players = Array.isArray(game.players) ? game.players : [];
      const hasPlayer = players.some(
        (p) => String(p?.username || '').trim().toLowerCase() === targetLower
      );
      if (hasPlayer) {
        return legacyId;
      }
    }
    return null;
  }

  async function resolveChessComPlayerUuid(username) {
    const key = String(username || '').trim().toLowerCase();
    if (!key) return null;
    if (autoWatchUuidCache.has(key)) {
      return autoWatchUuidCache.get(key);
    }
    const res = await fetch(`https://www.chess.com/callback/user/popup/${encodeURIComponent(username)}`, {
      credentials: 'include',
      cache: 'no-store'
    });
    if (!res.ok) return null;
    const data = await res.json();
    const uuid = typeof data?.uuid === 'string' && data.uuid.trim() ? data.uuid.trim() : null;
    if (uuid) {
      autoWatchUuidCache.set(key, uuid);
    }
    return uuid;
  }

  async function findNextLiveGameForPlayer(username, currentGameId, includeTopFeed = true) {
    const currentStr = currentGameId != null ? String(currentGameId) : '';

    // 1. Check game-over / rematch modal only (avoid sidebar watch lists or unrelated chat links)
    const rematchScope = document.querySelector(
      '.game-over-modal-content, [data-cy="game-over-modal"], .board-modal-container, .rematch-banner'
    );
    if (rematchScope) {
      const domLinks = rematchScope.querySelectorAll('a[href*="/game/live/"], a[href*="/live/game/"]');
      for (const a of domLinks) {
        const href = a.getAttribute('href') || '';
        const m = href.match(/\/(?:game\/live|live\/game)\/(\d{6,})/i);
        if (m && m[1] !== currentStr) {
          return m[1];
        }
      }
    }

    // 2. Primary: resolve user UUID -> real-time Chess.com Presence API (works for any player)
    try {
      const uuid = await resolveChessComPlayerUuid(username);
      if (uuid) {
        const presRes = await fetch(
          `https://www.chess.com/service/presence/users?ids=${encodeURIComponent(uuid)}`,
          { credentials: 'include', cache: 'no-store' }
        );
        if (presRes.ok) {
          const presJson = await presRes.json();
          const nextFromPresence = findNextGameIdInPresence(presJson, currentStr);
          if (nextFromPresence) return nextFromPresence;
        }
      }
    } catch {}

    // 3. Fallback: scan top live games feed for titled/high-rated players
    if (!includeTopFeed) return null;
    try {
      const topRes = await fetch('https://www.chess.com/service/gamelist/top?limit=150&from=0', {
        credentials: 'include',
        cache: 'no-store'
      });
      if (topRes.ok) {
        const topList = await topRes.json();
        const nextFromTop = findLiveGameIdInGamelist(topList, username, currentStr);
        if (nextFromTop) return nextFromTop;
      }
    } catch {}

    return null;
  }

  function renderAutoWatchPill(player, otherPlayer) {
    if (!document.body) return;
    if (!autoWatchHost || !autoWatchHost.isConnected) {
      autoWatchHost?.remove();
      const host = document.createElement('div');
      host.className = 'clgr-autowatch-host';
      host.setAttribute('data-clgr-ui', 'true');
      host.style.cssText =
        'position:fixed;bottom:60px;right:16px;z-index:9995;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;';
      const shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = `
        <style>
          @keyframes fadeUp { from { opacity:0; transform:translateY(6px); } to { opacity:1; transform:translateY(0); } }
          @keyframes pulseDot { 0%,100% { opacity:1; } 50% { opacity:.45; } }
          .pill { display:inline-flex; align-items:center; gap:9px; padding:7px 11px; border-radius:12px; background:rgba(26,25,23,0.92); backdrop-filter:blur(14px); border:1px solid rgba(255,255,255,0.11); box-shadow:0 12px 28px rgba(0,0,0,0.48); color:#f3f2f0; font-size:12px; font-weight:600; animation:fadeUp .18s ease-out; }
          .dot { width:8px; height:8px; border-radius:50%; background:#81b64c; box-shadow:0 0 8px rgba(129,182,76,0.65); flex-shrink:0; animation:pulseDot 1.8s ease-in-out infinite; }
          .btn { all:unset; cursor:pointer; padding:3px 8px; border-radius:7px; background:rgba(255,255,255,0.08); color:#d8d6d2; font-size:11px; font-weight:700; transition:background-color .12s,color .12s; }
          .btn:hover { background:rgba(129,182,76,0.25); color:#fff; }
          .close { all:unset; cursor:pointer; width:20px; height:20px; border-radius:6px; display:inline-flex; align-items:center; justify-content:center; color:#9a9895; font-size:14px; font-weight:700; transition:background-color .12s,color .12s; }
          .close:hover { background:rgba(255,255,255,0.1); color:#fff; }
        </style>
        <div class="pill">
          <span class="dot"></span>
          <span class="label"></span>
          <button type="button" class="btn switch-btn" style="display:none">Switch</button>
          <button type="button" class="close" title="Cancel auto-watch">×</button>
        </div>
      `;
      autoWatchHost = host;
      document.body.appendChild(host);
    }
    const shadow = autoWatchHost.shadowRoot;
    const label = shadow.querySelector('.label');
    const switchBtn = shadow.querySelector('.switch-btn');
    const closeBtn = shadow.querySelector('.close');
    if (label && !autoWatchNavigated) {
      label.textContent = `Auto-watching ${player} · Waiting for next game...`;
    }
    if (switchBtn) {
      if (otherPlayer && otherPlayer.toLowerCase() !== player.toLowerCase()) {
        switchBtn.style.display = 'inline-block';
        switchBtn.textContent = `Follow ${otherPlayer}`;
        switchBtn.onclick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          autoWatchFollowedPlayer = otherPlayer;
          try { sessionStorage.setItem('clgr_auto_watch_player', otherPlayer); } catch {}
          renderAutoWatchPill(otherPlayer, player);
        };
      } else {
        switchBtn.style.display = 'none';
      }
    }
    if (closeBtn) {
      closeBtn.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        autoWatchCancelledForGame = getCurrentSpectatedGameId() || window.location.pathname;
        stopAutoWatchSpectator();
      };
    }
  }

  function syncAutoWatchSpectator() {
    if (liveFeatureSettings.autoWatchGames !== true || autoWatchNavigated) {
      stopAutoWatchSpectator();
      return;
    }
    const currentGameId = getCurrentSpectatedGameId();
    const gameKey = currentGameId || window.location.pathname;
    if (autoWatchCancelledForGame === gameKey) {
      stopAutoWatchSpectator();
      return;
    }

    const pageState = inspectPageGameState();
    const isGameOver =
      Boolean(pageState.hasGameOverModal) ||
      Boolean(pageState.mainWorldGameOver) ||
      Boolean(pageState.callbackGameOver) ||
      Boolean(pageState.result && TERMINAL_RESULT_REGEX.test(pageState.result));

    if (!isGameOver) {
      stopAutoWatchSpectator();
      return;
    }

    // Verify user is spectating (not playing their own game or on analysis/daily routes)
    if (/^\/(analysis|puzzles|computer|play\/computer)(\/|$)/i.test(window.location.pathname || '')) {
      stopAutoWatchSpectator();
      return;
    }
    const me = String(detectLoggedInUserFallback() || '').trim().toLowerCase();
    const boardEl = findPrimaryBoardElement();
    const isFlipped =
      Boolean(latestMainWorldState?.isFlipped) ||
      Boolean(boardEl?.classList?.contains('flipped'));
    const players = boardEl ? extractPlayerMetadata(isFlipped) : { white: {}, black: {} };
    const cleanPlayerName = (n) => {
      const s = String(n || '').trim();
      return !s || /^(white|black|player|opponent)$/i.test(s) ? '' : s;
    };
    const wName = cleanPlayerName(players.white?.username);
    const bName = cleanPlayerName(players.black?.username);
    if (!wName && !bName) return;
    if (me && (wName.toLowerCase() === me || bName.toLowerCase() === me)) {
      stopAutoWatchSpectator();
      return;
    }

    let savedFollow = '';
    try { savedFollow = sessionStorage.getItem('clgr_auto_watch_player') || ''; } catch {}
    const curFollowLower = String(autoWatchFollowedPlayer || '').toLowerCase();
    const matchesCurrent = curFollowLower && (curFollowLower === wName.toLowerCase() || curFollowLower === bName.toLowerCase());
    if (!matchesCurrent) {
      if (savedFollow && (savedFollow.toLowerCase() === wName.toLowerCase() || savedFollow.toLowerCase() === bName.toLowerCase())) {
        autoWatchFollowedPlayer = savedFollow.toLowerCase() === wName.toLowerCase() ? wName : bName;
      } else {
        autoWatchFollowedPlayer = wName || bName;
      }
    }
    const otherPlayer = String(autoWatchFollowedPlayer || '').toLowerCase() === wName.toLowerCase() ? bName : wName;
    renderAutoWatchPill(autoWatchFollowedPlayer, otherPlayer);

    // If SPA navigated to a different finished game, restart timer so closure uses fresh currentGameId
    if (autoWatchPollTimer && autoWatchActiveGameId !== gameKey) {
      clearTimeout(autoWatchInitialTimer);
      clearInterval(autoWatchPollTimer);
      autoWatchInitialTimer = null;
      autoWatchPollTimer = null;
    }
    if (autoWatchPollTimer) return;
    autoWatchActiveGameId = gameKey;
    autoWatchPollCount = 0;

    const pollOnce = async () => {
      if (autoWatchPollInFlight || document.hidden || autoWatchNavigated || liveFeatureSettings.autoWatchGames !== true) {
        return;
      }
      if (++autoWatchPollCount > 450) {
        stopAutoWatchSpectator();
        return;
      }
      const target = autoWatchFollowedPlayer;
      if (!target) return;
      autoWatchPollInFlight = true;
      try {
        const nextId = await findNextLiveGameForPlayer(target, currentGameId, autoWatchPollCount % 4 === 1);
        if (nextId && !autoWatchNavigated && liveFeatureSettings.autoWatchGames === true) {
          autoWatchNavigated = true;
          const label = autoWatchHost?.shadowRoot?.querySelector('.label');
          if (label) label.textContent = `Auto-watching ${target} · Joining new game...`;
          try { sessionStorage.setItem('clgr_auto_watch_player', target); } catch {}
          window.location.href = `https://www.chess.com/game/live/${nextId}`;
        }
      } catch {} finally {
        autoWatchPollInFlight = false;
      }
    };

    autoWatchInitialTimer = setTimeout(pollOnce, 120);
    autoWatchPollTimer = setInterval(pollOnce, 650);
  }

  function syncSpectatorEvalBar() {
    const check = checkCurrentPageSpectatorGate();
    if (!check.allowed || !check.boardEl || !check.fen) {
      if (check.reason && check.reason !== lastLoggedSpectatorBlockReason) {
        lastLoggedSpectatorBlockReason = check.reason;
        console.debug('[CLGR Spectator]', check.reason);
      }
      unmountSpectatorEvalBar();
      return;
    }
    lastLoggedSpectatorBlockReason = null;

    ensureSpectatorEvalBarDom();
    positionSpectatorEvalBar(check.boardEl);

    if (spectatorObservedBoard !== check.boardEl && typeof ResizeObserver === 'function') {
      if (spectatorResizeObserver) spectatorResizeObserver.disconnect();
      spectatorResizeObserver = new ResizeObserver(() => {
        if (check.boardEl && spectatorEvalHost) positionSpectatorEvalBar(check.boardEl);
        if (check.boardEl && spectatorBoardOverlayHost) positionSpectatorBoardOverlay(check.boardEl);
      });
      spectatorResizeObserver.observe(check.boardEl);
      spectatorObservedBoard = check.boardEl;
    }

    renderSpectatorEvalVisuals(latestSpectatorEval, check.isFlipped);
    renderSpectatorBoardBestMove(latestSpectatorEval, check.fen, check.boardEl, check.isFlipped);

    const desiredDepth = liveFeatureSettings.evalBarDepth ?? 18;
    const reqSig = `${check.fen}|${desiredDepth}|${window.location.pathname}`;
    if (
      (check.fen !== lastSpectatorFenSent || desiredDepth !== lastSpectatorDepthSent) &&
      spectatorBlockedForSig !== reqSig &&
      typeof chrome !== 'undefined' &&
      chrome.runtime?.sendMessage
    ) {
      if (check.fen !== lastSpectatorFenSent) {
        removeSpectatorSwingAlert();
        latestSpectatorEval = latestSpectatorEval
          ? { ...latestSpectatorEval, fen: check.fen, depth: 0, bestMoveUci: null, bestMoveSan: null, done: false }
          : null;
        renderSpectatorEvalVisuals(latestSpectatorEval, check.isFlipped);
        renderSpectatorBoardBestMove(latestSpectatorEval, check.fen, check.boardEl, check.isFlipped);
      }
      const sentFen = check.fen;
      lastSpectatorFenSent = sentFen;
      lastSpectatorDepthSent = desiredDepth;
      const reqId = ++spectatorReqCounter;
      activeSpectatorReqId = reqId;
      chrome.runtime.sendMessage({
        type: 'EVALUATE_SPECTATOR_FEN',
        fen: sentFen,
        depth: desiredDepth,
        requestId: reqId,
        isVerifiedSpectator: true,
        isWatchTabActive: Boolean(check.isWatchTabActive)
      }).then((res) => {
        if (!res || !res.ok) {
          if (res?.blocked || res?.disabled) {
            spectatorBlockedForSig = reqSig;
          } else if (lastSpectatorFenSent === sentFen && lastSpectatorDepthSent === desiredDepth) {
            lastSpectatorFenSent = null;
            lastSpectatorDepthSent = null;
          }
        }
      }).catch(() => {
        if (lastSpectatorFenSent === sentFen && lastSpectatorDepthSent === desiredDepth) {
          lastSpectatorFenSent = null;
          lastSpectatorDepthSent = null;
        }
      });
    }
  }

  function buildNightDarkBoardDataUri() {
    let rects =
      '<defs>' +
      '<linearGradient id="dl" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#5d6675"/><stop offset="100%" stop-color="#4e5664"/></linearGradient>' +
      '<linearGradient id="dd" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#313742"/><stop offset="100%" stop-color="#272c35"/></linearGradient>' +
      '</defs>' +
      '<rect width="800" height="800" fill="url(#dd)"/>';
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if ((r + c) % 2 === 0) {
          rects += `<rect x="${c * 100}" y="${r * 100}" width="100" height="100" fill="url(#dl)"/>`;
        }
      }
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800">${rects}</svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  function buildNightDarkPieceDataUri(code) {
    const isWhite = code[0] === 'w';
    const t = code[1];
    const gradId = isWhite ? 'wg' : 'bg';
    const defs = isWhite
      ? `<defs><linearGradient id="${gradId}" x1="0.15" y1="0.05" x2="0.85" y2="0.95"><stop offset="0%" stop-color="#e2e7f0"/><stop offset="55%" stop-color="#c6cedb"/><stop offset="100%" stop-color="#9fa9ba"/></linearGradient></defs>`
      : `<defs><linearGradient id="${gradId}" x1="0.15" y1="0.05" x2="0.85" y2="0.95"><stop offset="0%" stop-color="#2e3440"/><stop offset="55%" stop-color="#1c2028"/><stop offset="100%" stop-color="#11141a"/></linearGradient></defs>`;
    const fill = `url(#${gradId})`;
    const stroke = isWhite ? '#151921' : '#8592a8';
    const inner = isWhite ? '#2c3340' : '#96a3ba';
    const shapes = {
      p: `<path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z" fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round"/>`,
      r: `<g fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5"/><path d="M34 14l-3 3H14l-3-3"/><path d="M31 17v12.5H14V17"/><path d="M31 29.5l1.5 2.5h-20l1.5-2.5"/><path d="M11 14h23" fill="none"/><path d="M14 17.5h17M14 29h17" stroke="${inner}" stroke-width="1.2" opacity="${isWhite ? '0.45' : '0.8'}"/></g>`,
      n: `<g fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21"/><path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3"/><circle cx="15" cy="15.5" r="1.25" fill="${inner}" stroke="none"/><path d="M9.5 25.5a0.5 0.5 0 1 1-1 0 .5.5 0 1 1 1 0z" fill="${inner}" stroke="none"/><path d="M24 11.5c6.5 2 10.5 9 10.5 24.5" fill="none" stroke="${inner}" stroke-width="1.3" opacity="${isWhite ? '0.35' : '0.65'}"/></g>`,
      b: `<g fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.354.49-2.323.47-3-.5 1.354-1.94 3-2 3-2z"/><path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/><circle cx="22.5" cy="8" r="2.5"/><path d="M17.5 26h10M15 30h15M22.5 15.5v5M20 18h5" stroke="${inner}" stroke-width="1.5"/></g>`,
      q: `<g fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="12" r="2.5"/><circle cx="14" cy="9" r="2.5"/><circle cx="22.5" cy="8" r="2.5"/><circle cx="31" cy="9" r="2.5"/><circle cx="39" cy="12" r="2.5"/><path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z"/><path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z"/><path d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" fill="none" stroke="${inner}" stroke-width="1.3"/></g>`,
      k: `<g fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 11.63V6M20 8h5" stroke="${stroke}" stroke-width="2.1"/><path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5"/><path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z"/><path d="M11.5 30c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0" fill="none" stroke="${inner}" stroke-width="1.35"/></g>`
    };
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45 45">${defs}${shapes[t] || ''}</svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  /**
   * Builds CSS that replaces ONLY the chessboard and chess pieces with a refined
   * low-glare midnight-slate dark board (#5d6675 / #272c35) and shaded pieces —
   * leaving Chess.com's website theme completely untouched.
   */
  function buildChessComNightModeCss() {
    const boardUri = buildNightDarkBoardDataUri();
    const pieceVarLines = [];
    const pieceClassLines = [];
    for (const code of PIECE_CODES) {
      const uri = buildNightDarkPieceDataUri(code);
      pieceVarLines.push(`        --theme-piece-set-${code}: url("${uri}") !important;`);
      pieceClassLines.push(
        `      html[data-clgr-night="true"] .piece.${code}, html[data-clgr-night="true"] .promotion-piece.${code} { background-image: url("${uri}") !important; filter: drop-shadow(0 2px 2px rgba(0, 0, 0, 0.42)); }`
      );
    }

    return `
      html[data-clgr-night="true"] {
        --theme-board-style-image: url("${boardUri}") !important;
        --theme-board-style-coordinate-color-light: #242932 !important;
        --theme-board-style-coordinate-color-dark: #9aa5b8 !important;
        --theme-board-style-highlight-color: rgba(232, 184, 75, 0.34) !important;
${pieceVarLines.join('\n')}
      }
      html[data-clgr-night="true"] wc-chess-board,
      html[data-clgr-night="true"] chess-board,
      html[data-clgr-night="true"] #board-single,
      html[data-clgr-night="true"] #board-layout-chessboard .board {
        background-image: url("${boardUri}") !important;
        background-size: 100% 100% !important;
        box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
      }
      html[data-clgr-night="true"] .coordinate-light {
        fill: #242932 !important;
      }
      html[data-clgr-night="true"] .coordinate-dark {
        fill: #9aa5b8 !important;
      }
${pieceClassLines.join('\n')}
    `;
  }

  function removeNightDarkMode() {
    if (nightModeStyleEl) {
      nightModeStyleEl.remove();
      nightModeStyleEl = null;
    }
    document.documentElement?.removeAttribute('data-clgr-night');
  }

  function syncNightDarkMode() {
    const rootEl = document.documentElement;
    if (!rootEl) return;
    if (liveFeatureSettings.nightDarkMode !== true) {
      removeNightDarkMode();
      return;
    }
    rootEl.setAttribute('data-clgr-night', 'true');
    if (!nightModeStyleEl || !nightModeStyleEl.isConnected) {
      nightModeStyleEl?.remove();
      const style = document.createElement('style');
      style.id = 'clgr-night-mode-style';
      style.setAttribute('data-clgr-ui', 'true');
      style.textContent = buildChessComNightModeCss();
      (document.head || rootEl).appendChild(style);
      nightModeStyleEl = style;
    }
  }

  /* -------------------- Optional Chess.com /puzzles Unlimited Free Launcher -------------------- */

  function removePuzzlesPageLauncher() {
    document.querySelectorAll('.clgr-puzzles-floating').forEach((el) => el.remove());
  }

  function syncPuzzlesPageLauncher() {
    const isPuzzlesRoute = /^\/puzzles(\/|$)/i.test(window.location.pathname);
    if (!isPuzzlesRoute || liveFeatureSettings.puzzlesEnabled === false || dismissedPuzzlesLauncher) {
      removePuzzlesPageLauncher();
      return;
    }

    const existing = document.querySelector('.clgr-puzzles-floating');
    if (existing && existing.isConnected) return;

    const host = document.createElement('div');
    host.className = 'clgr-puzzles-floating';
    host.setAttribute('data-clgr-ui', 'true');

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          display: block;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
        }
        .wrap {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding: 4px 6px 4px 7px;
          border-radius: 999px;
          background: rgba(38, 36, 33, 0.94);
          backdrop-filter: blur(10px);
          border: 1px solid rgba(255, 255, 255, 0.13);
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.44);
          transition: border-color 0.15s ease, box-shadow 0.15s ease;
        }
        .wrap:hover {
          border-color: rgba(129, 182, 76, 0.55);
        }
        .btn {
          all: unset;
          box-sizing: border-box;
          display: inline-flex;
          align-items: center;
          gap: 7px;
          min-height: 24px;
          padding: 1px 4px 1px 0;
          color: #f1f1f1;
          font-size: 12.5px;
          font-weight: 600;
          cursor: pointer;
          white-space: nowrap;
        }
        .btn:hover { color: #ffffff; }
        .badge {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 22px;
          height: 22px;
          border-radius: 50%;
          background: #81b64c;
          flex-shrink: 0;
        }
        .dismiss {
          all: unset;
          box-sizing: border-box;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 22px;
          height: 22px;
          border-radius: 50%;
          background: transparent;
          color: #9e9c99;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          transition: background-color 0.14s ease, color 0.14s ease;
        }
        .dismiss:hover {
          background: rgba(255, 255, 255, 0.1);
          color: #ffffff;
        }
      </style>
      <div class="wrap">
        <button type="button" class="btn">
          <span class="badge">
            <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
              <path d="M20.5 11H19V7a2 2 0 00-2-2h-4V3.5a2.5 2.5 0 00-5 0V5H4a2 2 0 00-2 2v3.8h1.5a2.7 2.7 0 010 5.4H2V20a2 2 0 002 2h3.8v-1.5a2.7 2.7 0 015.4 0V22H17a2 2 0 002-2v-4h1.5a2.5 2.5 0 000-5z" fill="#ffffff"/>
            </svg>
          </span>
          <span>Free Puzzles</span>
        </button>
        <button type="button" class="dismiss" title="Hide" aria-label="Hide">×</button>
      </div>
    `;

    shadow.querySelector('.btn').addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        chrome.runtime.sendMessage({ type: 'OPEN_FREE_PUZZLES' }).catch(() => {});
      }
    });
    shadow.querySelector('.dismiss').addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      dismissedPuzzlesLauncher = true;
      host.remove();
    });

    document.body.appendChild(host);
  }

  async function checkGameAndAutoLaunch() {
    await ensureThemeStylesheetLoaded();
    detectLoggedInUserFallback();

    try {
      const theme = extractExactChessComTheme(document, window);
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        chrome.runtime.sendMessage({ type: 'SYNC_CHESSCOM_THEME', theme }).catch(() => {});
      }
    } catch {}

    syncSpectatorEvalBar();
    syncAutoWatchSpectator();
    syncPuzzlesPageLauncher();

    let extracted = collectFinishedGamePayload();
    if (!extracted.ok && !extracted.isLiveGame) {
      const ref = detectChessComGameRef();
      if (ref) {
        const cb = await fetchChessComCallbackGame(ref);
        if (cb && cb.isFinished) {
          extracted = collectFinishedGamePayload();
        }
      }
    }

    if (!extracted.ok) {
      removeInjectedButtons();
      return;
    }

    const sig = extracted.payload.gameSignature;
    if (liveFeatureSettings.analysisEnabled === false) {
      removeInjectedButtons();
      return;
    }
    mountSingleReviewButton(sig);

    // Auto-open is strictly opt-in (OFF by default) so finished games never interrupt the user
    const isAnalysisPage = window.location.pathname.includes('/analysis/');
    if (!isAnalysisPage && liveFeatureSettings.analysisEnabled !== false && sig && sig !== lastAutoTriggeredSig && typeof chrome !== 'undefined' && chrome.storage?.local) {
      try {
        const stored = await chrome.storage.local.get(['reviewSettings']);
        const optIn =
          stored?.reviewSettings?.autoOpenOnFinish === true &&
          stored?.reviewSettings?.userExplicitAutoOpen === true;
        if (optIn && chrome.runtime?.sendMessage) {
          lastAutoTriggeredSig = sig;
          chrome.runtime.sendMessage({
            type: 'OPEN_LOCAL_REVIEW',
            autoTriggered: true,
            payload: extracted.payload
          }).catch(() => {});
        }
      } catch {}
    }
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined' && window.top === window.self) {
    // Cleanly replace any prior/invalidated content-script instance on extension reload
    if (window.__CLGR_INSTANCE__ && typeof window.__CLGR_INSTANCE__.destroy === 'function') {
      try {
        window.__CLGR_INSTANCE__.destroy();
      } catch {}
    }
    removeInjectedButtons();
    removePuzzlesPageLauncher();

    // Load initial toggle settings & listen for live popup toggle flips
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.get(['reviewSettings', 'clgrLoggedInUser']).then((stored) => {
        const s = stored?.reviewSettings || {};
        liveFeatureSettings.spectatorEvalBar = s.spectatorEvalBar !== false;
        liveFeatureSettings.spectatorShowBestMove = s.spectatorShowBestMove !== false;
        liveFeatureSettings.autoWatchGames = s.autoWatchGames === true;
        liveFeatureSettings.nightDarkMode = s.nightDarkMode === true;
        liveFeatureSettings.puzzlesEnabled = s.puzzlesEnabled !== false;
        liveFeatureSettings.analysisEnabled = s.analysisEnabled !== false;
        liveFeatureSettings.spectatorExplainMove = s.spectatorExplainMove !== false;
        liveFeatureSettings.evalBarDepth = normalizeContentEvalBarDepth(s);
        if (typeof stored?.clgrLoggedInUser === 'string' && stored.clgrLoggedInUser.trim()) {
          cachedStoredChessComUser = stored.clgrLoggedInUser.trim();
        }
        syncNightDarkMode();
        syncSpectatorEvalBar();
        syncPuzzlesPageLauncher();
        if (liveFeatureSettings.analysisEnabled === false) removeInjectedButtons();
        else scheduleCheck();
      }).catch(() => {});
    }

    const onStorageChanged = (changes, area) => {
      if (area !== 'local' || !changes.reviewSettings) return;
      const next = changes.reviewSettings.newValue || {};
      liveFeatureSettings.spectatorEvalBar = next.spectatorEvalBar !== false;
      liveFeatureSettings.spectatorShowBestMove = next.spectatorShowBestMove !== false;
      liveFeatureSettings.autoWatchGames = next.autoWatchGames === true;
      liveFeatureSettings.nightDarkMode = next.nightDarkMode === true;
      liveFeatureSettings.puzzlesEnabled = next.puzzlesEnabled !== false;
      liveFeatureSettings.analysisEnabled = next.analysisEnabled !== false;
      liveFeatureSettings.spectatorExplainMove = next.spectatorExplainMove !== false;
      if (liveFeatureSettings.analysisEnabled === false) removeInjectedButtons();
      else scheduleCheck();
      if (liveFeatureSettings.spectatorExplainMove === false) removeSpectatorExplanation();
      syncNightDarkMode();
      if (spectatorShadowEls?.bestToggleBtn) {
        const showBestOn = liveFeatureSettings.spectatorShowBestMove !== false;
        spectatorShadowEls.bestToggleBtn.classList.toggle('off', !showBestOn);
        spectatorShadowEls.bestToggleBtn.textContent = showBestOn ? '✓ Best Move' : '○ Best Move';
      }
      const nextDepth = normalizeContentEvalBarDepth(next);
      if (nextDepth !== liveFeatureSettings.evalBarDepth) {
        liveFeatureSettings.evalBarDepth = nextDepth;
        lastSpectatorFenSent = null;
        lastSpectatorDepthSent = null;
        if (spectatorShadowEls?.menuBtns) {
          spectatorShadowEls.menuBtns.forEach((b) => {
            b.classList.toggle('active', String(b.dataset.depth) === String(nextDepth));
          });
        }
      }
      syncSpectatorEvalBar();
      syncPuzzlesPageLauncher();
    };
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener(onStorageChanged);
    }

    const onViewportChange = () => {
      if (spectatorObservedBoard) {
        if (spectatorEvalHost) positionSpectatorEvalBar(spectatorObservedBoard);
        if (spectatorBoardOverlayHost) positionSpectatorBoardOverlay(spectatorObservedBoard);
      }
    };
    window.addEventListener('resize', onViewportChange, { passive: true });
    window.addEventListener('scroll', onViewportChange, { passive: true });

    const onMainWorldState = (e) => {
      let detail = e?.detail;
      if (typeof detail === 'string') {
        try {
          detail = JSON.parse(detail);
        } catch {
          detail = null;
        }
      }
      if (detail && typeof detail === 'object') {
        const prevOver = latestMainWorldState?.isGameOver;
        const prevFen = latestMainWorldState?.currentFen;
        const prevFlip = latestMainWorldState?.isFlipped;
        const prevUser = latestMainWorldState?.loggedInUser;
        const prevReadOnly = latestMainWorldState?.isReadOnly;
        const prevMode = latestMainWorldState?.gameMode;
        latestMainWorldState = detail;

        if (
          detail.currentFen !== prevFen ||
          detail.isFlipped !== prevFlip ||
          detail.loggedInUser !== prevUser ||
          detail.isReadOnly !== prevReadOnly ||
          detail.gameMode !== prevMode ||
          detail.isGameOver !== prevOver
        ) {
          syncSpectatorEvalBar();
        }
        if (!prevOver && detail.isGameOver) {
          checkGameAndAutoLaunch();
          syncAutoWatchSpectator();
        }
      }
    };
    window.addEventListener('CLGR_MAIN_WORLD_STATE', onMainWorldState);

    const onDocClickCloseSpectatorMenu = (ev) => {
      if (spectatorShadowEls?.menu && !spectatorShadowEls.menu.classList.contains('hidden')) {
        const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
        if (!spectatorEvalHost || (!path.includes(spectatorEvalHost) && !spectatorEvalHost.contains(ev.target))) {
          spectatorShadowEls.menu.classList.add('hidden');
        }
      }
    };
    document.addEventListener('click', onDocClickCloseSpectatorMenu);

    const onRuntimeMessage = (msg, _sender, sendResponse) => {
      if (msg && msg.type === 'EXTRACT_GAME_FOR_POPUP') {
        syncSpectatorEvalBar();
        syncPuzzlesPageLauncher();
        collectFinishedGamePayloadAsync()
          .then((res) => {
            syncSpectatorEvalBar();
            sendResponse(res);
          })
          .catch((err) =>
            sendResponse({
              ok: false,
              error: err?.message || String(err)
            })
          );
        return true;
      }

      if (msg && msg.type === 'SPECTATOR_EVAL_UPDATE') {
        if (
          msg.fen &&
          msg.fen === lastSpectatorFenSent &&
          (!msg.requestId || msg.requestId === activeSpectatorReqId)
        ) {
          latestSpectatorEval = msg;
          const check = checkCurrentPageSpectatorGate();
          if (check.allowed && check.fen === msg.fen) {
            renderSpectatorEvalVisuals(latestSpectatorEval, check.isFlipped);
            renderSpectatorBoardBestMove(latestSpectatorEval, check.fen, check.boardEl, check.isFlipped);
            evaluateSpectatorSwing(latestSpectatorEval, check.boardEl);
          } else if (!check.allowed) {
            unmountSpectatorEvalBar();
          }
        }
        return false;
      }

      return false;
    };
    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener(onRuntimeMessage);
    }

    let debounceTimer = null;
    const scheduleCheck = () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(checkGameAndAutoLaunch, 320);
    };

    const isOwnMutationNode = (node) => {
      if (!node || node.nodeType !== 1) return false;
      return Boolean(
        node.getAttribute?.('data-clgr-ui') === 'true' ||
        node.getAttribute?.(INJECTED_ATTR) === 'true' ||
        node.closest?.('[data-clgr-ui="true"]')
      );
    };

    const observer = new MutationObserver((mutations) => {
      let hasExternalChange = false;
      for (const m of mutations) {
        if (isOwnMutationNode(m.target)) continue;
        if (m.type === 'childList') {
          const touched = [...Array.from(m.addedNodes), ...Array.from(m.removedNodes)];
          if (touched.length > 0 && touched.every(isOwnMutationNode)) continue;
        }
        hasExternalChange = true;
        break;
      }
      if (hasExternalChange) scheduleCheck();
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class']
    });

    let lastSeenHref = window.location.href;
    const spectatorHeartbeat = setInterval(() => {
      if (document.hidden && window.location.href === lastSeenHref) return;
      if (window.location.href !== lastSeenHref) {
        lastSeenHref = window.location.href;
        dismissedFloatingForSig = null;
        dismissedPuzzlesLauncher = false;
        autoWatchNavigated = false;
        autoWatchCancelledForGame = null;
        spectatorBlockedForSig = null;
        prevSpectatorSettledEval = null;
        removeSpectatorSwingAlert();
        window.dispatchEvent(new CustomEvent('CLGR_REQUEST_MAIN_WORLD_STATE'));
        checkGameAndAutoLaunch();
        return;
      }
      syncSpectatorEvalBar();
      syncAutoWatchSpectator();
    }, 800);

    const onGlobalKeydown = async (ev) => {
      if (!ev || !ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
      if (String(ev.key || '').toLowerCase() !== 'd') return;
      const originTarget = (typeof ev.composedPath === 'function' ? ev.composedPath()[0] : null) || ev.target;
      const tag = String(originTarget?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || originTarget?.isContentEditable) return;
      ev.preventDefault();
      const nextVal = liveFeatureSettings.nightDarkMode !== true;
      liveFeatureSettings.nightDarkMode = nextVal;
      syncNightDarkMode();
      try {
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
          const stored = await chrome.storage.local.get(['reviewSettings']);
          await chrome.storage.local.set({
            reviewSettings: { ...(stored?.reviewSettings || {}), nightDarkMode: nextVal }
          });
        }
      } catch {}
    };
    document.addEventListener('keydown', onGlobalKeydown);

    window.__CLGR_INSTANCE__ = {
      destroy() {
        clearTimeout(debounceTimer);
        clearInterval(spectatorHeartbeat);
        removeSpectatorExplanation();
        observer.disconnect();
        unmountSpectatorEvalBar();
        stopAutoWatchSpectator();
        removeNightDarkMode();
        removePuzzlesPageLauncher();
        window.removeEventListener('CLGR_MAIN_WORLD_STATE', onMainWorldState);
        window.removeEventListener('resize', onViewportChange);
        window.removeEventListener('scroll', onViewportChange);
        document.removeEventListener('click', onDocClickCloseSpectatorMenu);
        document.removeEventListener('keydown', onGlobalKeydown);
        try {
          if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
            chrome.storage.onChanged.removeListener(onStorageChanged);
          }
          if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
            chrome.runtime.onMessage.removeListener(onRuntimeMessage);
          }
        } catch {}
        removeInjectedButtons();
      }
    };

    window.dispatchEvent(new CustomEvent('CLGR_REQUEST_MAIN_WORLD_STATE'));
    if (typeof chrome === 'undefined' || !chrome.storage?.local) {
      scheduleCheck();
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      BOARD_CDN_PATH_MAP,
      decodeTCN,
      decodeTCNToSanMoves,
      parseThemeCssVariables,
      validateGameIsFinished,
      validateSpectatorEvalAllowed,
      cleanSanFromMoveNode,
      extractExactChessComTheme,
      ensureTerminalResultInPgn,
      formatTenthsToClkTag,
      buildPgnString,
      buildSpectatorArrowPath,
      buildSpectatorBestMoveOverlaySvgMarkup,
      getExactBoardGridRect,
      buildChessComNightModeCss,
      findNextGameIdInPresence,
      findLiveGameIdInGamelist,
      explainBestMoveText
    };
  }
})();
