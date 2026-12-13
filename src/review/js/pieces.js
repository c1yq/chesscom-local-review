/**
 * Chess.com Official CDN Board Textures, Piece Sprite Sets, Fallback Neo Vector SVGs,
 * Default Chess.com Player Avatar SVGs, and Geometric Classification Badge Icons.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ChessAssets = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const CHESSCOM_BOARDS_CDN = 'https://images.chesscomfiles.com/chess-themes/boards';
  const CHESSCOM_PIECES_CDN = 'https://images.chesscomfiles.com/chess-themes/pieces';

  // Complete 31 Official Chess.com Board Themes (extracted from shared.eager.js Aa dictionary)
  // Every boardImageUrl below is verified 200 OK on images.chesscomfiles.com
  const RAW_BOARD_DEFS = {
    green: ['Green', '#edeed1', '#779952', 'green', 'rgba(255, 255, 51, 0.5)'],
    dark_wood: ['Wood', '#e7cdb2', '#8d675e', 'dark_wood', 'rgba(204, 145, 34, 0.5)'],
    burled_wood: ['Burled Wood', '#d9b088', '#895132', 'burled_wood', 'rgba(238, 144, 22, 0.5)'],
    walnut: ['Walnut', '#c0a684', '#835f42', 'walnut', 'rgba(209, 165, 45, 0.5)'],
    glass: ['Glass', '#667188', '#282f3f', 'glass', 'rgba(91, 145, 179, 0.5)'],
    icy_sea: ['Icy Sea', '#c5d5dc', '#7a9db2', 'icy_sea', 'rgba(94, 215, 241, 0.5)'],
    '8_bit': ['8-Bit', '#f3f3f4', '#6a9b41', '8_bit', 'rgba(255, 255, 0, 0.5)'],
    bases: ['Bases', '#efcca1', '#c26b38', 'bases', 'rgba(245, 204, 42, 0.5)'],
    blue: ['Blue', '#ECECD7', '#4D6D92', 'blue', 'rgba(0, 165, 255, 0.5)'],
    brown: ['Brown', '#F0D9B5', '#B58863', 'brown', 'rgba(255, 255, 0, 0.5)'],
    bubblegum: ['Bubblegum', '#fff3f3', '#f9cdd3', 'bubblegum', 'rgba(222, 93, 111, 0.5)'],
    checkers: ['Checkers', '#999999', '#e3a6a9', 'checkers', 'rgba(250, 225, 138, 0.5)'],
    dash: ['Dash', '#bd9257', '#6b3a27', 'dash', 'rgba(236, 167, 34, 0.5)'],
    graffiti: ['Graffiti', '#aeaeae', '#b96f18', 'graffiti', 'rgba(243, 144, 17, 0.5)'],
    light: ['Light', '#dcdcdc', '#aaaaaa', 'light', 'rgba(164, 184, 196, 0.5)'],
    lolz: ['Lolz', '#e0e9e9', '#909898', 'lolz', 'rgba(163, 190, 205, 0.5)'],
    marble: ['Marble', '#c7bdaa', '#706b66', 'marble', 'rgba(240, 219, 134, 0.5)'],
    metal: ['Metal', '#c9c9c9', '#6e6e6e', 'metal', 'rgba(163, 190, 205, 0.5)'],
    neon: ['Neon', '#b9b9b9', '#636363', 'neon', 'rgba(109, 144, 166, 0.5)'],
    newspaper: ['Newspaper', '#d8d5ce', '#5a5956', 'newspaper', 'rgba(153, 151, 110, 0.5)'],
    orange: ['Orange', '#FCE4B2', '#D08B18', 'orange', 'rgba(255, 255, 0, 0.5)'],
    overlay: ['Overlay', '#789ebd', '#4878a0', 'overlay', 'rgba(13, 154, 207, 0.5)'],
    parchment: ['Parchment', '#F0D9B5', '#B58863', 'parchment', 'rgba(216, 204, 102, 0.5)'],
    purple: ['Purple', '#EFEFEF', '#8877B7', 'purple', 'rgba(125, 172, 201, 0.5)'],
    red: ['Red', '#F0D8BF', '#BA5546', 'red', 'rgba(248, 248, 147, 0.5)'],
    sand: ['Sand', '#e5d3c4', '#b8a590', 'sand', 'rgba(226, 188, 135, 0.5)'],
    sky: ['Sky', '#efefef', '#c2d7e2', 'sky', 'rgba(101, 218, 247, 0.5)'],
    stone: ['Stone', '#c8c3bd', '#666463', 'stone', 'rgba(54, 82, 95, 0.5)'],
    tan: ['Tan', '#FCE4B2', '#D08B18', 'tan', 'rgba(247, 216, 74, 0.5)'],
    tournament: ['Tournament', '#ebece8', '#316549', 'tournament', 'rgba(164, 194, 91, 0.5)'],
    translucent: ['Translucent', '#667188', '#282f3f', 'translucent', 'rgba(91, 145, 179, 0.5)']
  };

  // Official Chess.com boardStyle slug aliases from shared.eager.js Aa
  const BOARD_THEME_ALIASES = {
    default: 'green',
    wood: 'dark_wood',
    woodmid: 'dark_wood',
    wooddark: 'burled_wood',
    woodlight: 'parchment',
    natural: 'tan',
    nature: 'translucent',
    blackwhite: 'translucent',
    grey: 'light',
    marblebrown: 'graffiti',
    pink: 'bubblegum',
    winboard: 'tournament'
  };

  const BOARD_THEMES = {};
  for (const [key, [name, light, dark, cdnPath, highlight]] of Object.entries(RAW_BOARD_DEFS)) {
    BOARD_THEMES[key] = {
      name,
      slug: key,
      cdnPath,
      boardImageUrl: `${CHESSCOM_BOARDS_CDN}/${cdnPath}/200.png`,
      light,
      dark,
      highlight
    };
  }

  function resolveBoardThemeKey(slug) {
    if (!slug) return 'green';
    const clean = String(slug).toLowerCase().trim();
    if (BOARD_THEMES[clean]) return clean;
    if (BOARD_THEME_ALIASES[clean]) return BOARD_THEME_ALIASES[clean];
    return 'green';
  }

  // Complete 38 Official Chess.com Piece Sets (extracted from shared.eager.js ja dictionary)
  const PIECE_SETS = {
    neo: 'Neo',
    wood: 'Wood',
    neo_wood: 'Neo-Wood',
    glass: 'Glass',
    icy_sea: 'Icy Sea',
    classic: 'Classic',
    '3d_staunton': '3D Staunton',
    '3d_wood': '3D Wood',
    '3d_plastic': '3D Plastic',
    '3d_chesskid': '3D ChessKid',
    '8_bit': '8-Bit',
    alpha: 'Alpha',
    bases: 'Bases',
    book: 'Book',
    bubblegum: 'Bubblegum',
    cases: 'Cases',
    club: 'Club',
    condal: 'Condal',
    dash: 'Dash',
    game_room: 'Game Room',
    gothic: 'Gothic',
    graffiti: 'Graffiti',
    light: 'Light',
    lolz: 'Lolz',
    luca: 'Luca',
    marble: 'Marble',
    maya: 'Maya',
    metal: 'Metal',
    modern: 'Modern',
    nature: 'Nature',
    neon: 'Neon',
    newspaper: 'Newspaper',
    ocean: 'Ocean',
    sky: 'Sky',
    space: 'Space',
    tigers: 'Tigers',
    tournament: 'Tournament',
    vintage: 'Vintage'
  };

  const PIECE_SET_ALIASES = {
    '3dchesskid': '3d_chesskid',
    '3dplastic': '3d_plastic',
    '3dwood': '3d_wood',
    modern2: 'modern',
    real3d: 'neo'
  };

  function resolvePieceSetKey(pieceSet) {
    if (!pieceSet) return 'neo';
    const clean = String(pieceSet).toLowerCase().trim();
    if (PIECE_SETS[clean]) return clean;
    if (PIECE_SET_ALIASES[clean]) return PIECE_SET_ALIASES[clean];
    return 'neo';
  }

  function buildPieceUrlMapForSet(pieceSet = 'neo') {
    const resolved = resolvePieceSetKey(pieceSet);
    const codes = ['wp', 'wn', 'wb', 'wr', 'wq', 'wk', 'bp', 'bn', 'bb', 'br', 'bq', 'bk'];
    const map = {};
    for (const c of codes) {
      const key = c[0] === 'w' ? c[1].toUpperCase() : c[1].toLowerCase();
      map[key] = `${CHESSCOM_PIECES_CDN}/${resolved}/150/${c}.png`;
    }
    return map;
  }

  /**
   * Chess.com-style default player avatar SVG (pawn-user silhouette).
   */
  function getDefaultAvatarSvg(color = 'w') {
    const bg = color === 'w' ? '#4b4847' : '#383531';
    const fg = color === 'w' ? '#d5d4d2' : '#8b8987';
    return `<svg viewBox="0 0 40 40" width="100%" height="100%" aria-hidden="true">
      <rect width="40" height="40" fill="${bg}"/>
      <circle cx="20" cy="14" r="6.2" fill="${fg}"/>
      <path d="M9.5 35c1.2-7.5 5.3-11.2 10.5-11.2S29.3 27.5 30.5 35H9.5z" fill="${fg}"/>
    </svg>`;
  }

  // Fallback inline Neo vector SVGs (used if offline or for mini captured piece silhouettes)
  function getPieceSvg(pieceChar, paletteOverride = null) {
    if (!pieceChar) return '';
    const isWhite = pieceChar === pieceChar.toUpperCase();
    const t = pieceChar.toLowerCase();
    const fill = paletteOverride
      ? (isWhite ? paletteOverride.whiteFill : paletteOverride.blackFill)
      : (isWhite ? '#ffffff' : '#312e2b');
    const stroke = paletteOverride
      ? (isWhite ? paletteOverride.whiteStroke : paletteOverride.blackStroke)
      : (isWhite ? '#2c2a27' : '#141311');
    const inner = paletteOverride
      ? (isWhite ? paletteOverride.whiteInner : paletteOverride.blackInner)
      : (isWhite ? '#2c2a27' : '#d6d4d0');

    const shapes = {
      p: `<path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linecap="round"/>`,
      r: `<g fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5"/>
            <path d="M34 14l-3 3H14l-3-3"/>
            <path d="M31 17v12.5H14V17"/>
            <path d="M31 29.5l1.5 2.5h-20l1.5-2.5"/>
            <path d="M11 14h23" fill="none"/>
            ${!isWhite ? `<path d="M14 17.5h17M14 29h17" stroke="${inner}" stroke-width="1.2" opacity="0.65"/>` : ''}
          </g>`,
      n: `<g fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21"/>
            <path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3"/>
            <circle cx="15" cy="15.5" r="1.2" fill="${inner}" stroke="none"/>
            <path d="M9.5 25.5a0.5 0.5 0 1 1-1 0 .5.5 0 1 1 1 0z" fill="${inner}" stroke="none"/>
            ${!isWhite ? `<path d="M24 11.5c6.5 2 10.5 9 10.5 24.5" fill="none" stroke="${inner}" stroke-width="1.3" opacity="0.5"/>` : ''}
          </g>`,
      b: `<g fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.354.49-2.323.47-3-.5 1.354-1.94 3-2 3-2z"/>
            <path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/>
            <circle cx="22.5" cy="8" r="2.5"/>
            <path d="M17.5 26h10M15 30h15M22.5 15.5v5M20 18h5" stroke="${inner}" stroke-width="1.6"/>
          </g>`,
      q: `<g fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="6" cy="12" r="2.5"/>
            <circle cx="14" cy="9" r="2.5"/>
            <circle cx="22.5" cy="8" r="2.5"/>
            <circle cx="31" cy="9" r="2.5"/>
            <circle cx="39" cy="12" r="2.5"/>
            <path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z"/>
            <path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z"/>
            <path d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" fill="none" stroke="${inner}" stroke-width="1.3"/>
          </g>`,
      k: `<g fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M22.5 11.63V6M20 8h5" stroke="${stroke}" stroke-width="2.2"/>
            <path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5"/>
            <path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z"/>
            <path d="M11.5 30c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0" fill="none" stroke="${inner}" stroke-width="1.4"/>
          </g>`
    };

    const body = shapes[t];
    if (!body) return '';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45 45" class="piece-svg" aria-hidden="true">${body}</svg>`;
  }

  const NIGHT_DARK_BOARD_COLORS = Object.freeze({
    light: '#565e6b',
    dark: '#2c313a',
    coordLight: '#242932',
    coordDark: '#9aa5b8',
    highlight: 'rgba(232, 184, 75, 0.34)'
  });

  const NIGHT_DARK_PIECE_PALETTE = Object.freeze({
    whiteFill: '#cfd6e2',
    whiteStroke: '#151921',
    whiteInner: '#2c3340',
    blackFill: '#1c2028',
    blackStroke: '#8592a8',
    blackInner: '#96a3ba'
  });

  let cachedNightBoardUri = null;
  function getNightDarkBoardDataUri() {
    if (cachedNightBoardUri) return cachedNightBoardUri;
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
    cachedNightBoardUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    return cachedNightBoardUri;
  }

  let cachedNightPieceUrls = null;
  function buildNightDarkPieceUrlMap() {
    if (cachedNightPieceUrls) return { ...cachedNightPieceUrls };
    const map = {};
    for (const ch of ['P', 'N', 'B', 'R', 'Q', 'K', 'p', 'n', 'b', 'r', 'q', 'k']) {
      const svg = getPieceSvg(ch, NIGHT_DARK_PIECE_PALETTE);
      map[ch] = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    }
    cachedNightPieceUrls = map;
    return { ...map };
  }

  /**
   * Renders an authentic Chess.com piece sprite image with automatic 2x HiDPI (300px) srcset
   * and inline SVG fallback if offline.
   */
  function getPieceHtml(pieceChar, pieceUrls) {
    if (!pieceChar) return '';
    const url = pieceUrls && pieceUrls[pieceChar];
    if (!url) return getPieceSvg(pieceChar);
    const hiDpiUrl = url.includes('/150/') ? url.replace('/150/', '/300/') : null;
    const srcsetAttr = hiDpiUrl ? ` srcset="${url} 1x, ${hiDpiUrl} 2x"` : '';
    return `<img class="piece-img" src="${url}"${srcsetAttr} decoding="async" alt="${pieceChar}" draggable="false" />`;
  }

  /**
   * Crisp Chess.com-style inline vector figurine (`K, Q, R, B, N`) for dark-mode move lists,
   * Multi-PV engine lines, Opening Explorer, and move chips — replacing thin OS Unicode glyphs.
   * White figurines use bright `#f3f3f1` fill with dark detail; Black figurines use `#2b2926` fill
   * with a crisp `#c9c7c3` rim so both sides pop cleanly on `#262421` / `#1f1e1b` panels.
   */
  function getFigurineSvg(pieceUpper, color = 'w', size = 14) {
    const t = String(pieceUpper || '').toUpperCase();
    const isW = color !== 'b';
    const fill = isW ? '#f3f3f1' : '#2b2926';
    const stroke = isW ? '#262421' : '#cac8c4';
    const detail = isW ? '#262421' : '#cac8c4';
    const sw = isW ? '1.6' : '1.75';

    let body = '';
    if (t === 'N') {
      body = `<g fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
        <path d="M19 20H6.5c.2-4.6 4.6-4.2 4.2-9.5-1.5 1.2-3.2 2.2-4.7 1.8-.9-.2-.8-1.6-.1-2.6L9.2 5l1.3-2 1.8 1.6 1.9-1.5.7 2.1c3.6 1.4 5.2 5.4 4.1 14.8z"/>
        <circle cx="10.4" cy="7.7" r="1" fill="${detail}" stroke="none"/>
      </g>`;
    } else if (t === 'B') {
      body = `<g fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="12" cy="4.2" r="1.7"/>
        <path d="M8 17.5c1.6-1 6.4-1 8 0l1.2 2.5H6.8L8 17.5z"/>
        <path d="M8.4 17c-1.8-2.6-2-7.1 3.6-10.8 5.6 3.7 5.4 8.2 3.6 10.8H8.4z"/>
        <path d="M12 9.2v4.2M10.1 11.3h3.8" stroke="${detail}" stroke-width="1.5"/>
      </g>`;
    } else if (t === 'R') {
      body = `<g fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
        <path d="M6.5 20h11v-2.3h-11V20zM8 17.7v-7.5h8v7.5H8zM7 10.2V5.2h2.4v1.8h1.8V5.2h1.6v1.8h1.8V5.2H17v5H7z"/>
      </g>`;
    } else if (t === 'Q') {
      body = `<g fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="4.6" cy="7.2" r="1.3"/>
        <circle cx="8.3" cy="5.2" r="1.3"/>
        <circle cx="12" cy="4.4" r="1.3"/>
        <circle cx="15.7" cy="5.2" r="1.3"/>
        <circle cx="19.4" cy="7.2" r="1.3"/>
        <path d="M6.6 16.8L4.9 8.6l4 5.2-.4-6.9 3.5 6.8 3.5-6.8-.4 6.9 4-5.2-1.7 8.2H6.6z"/>
        <path d="M6.4 20h11.2l-.7-3.2H7.1L6.4 20z"/>
      </g>`;
    } else if (t === 'K') {
      body = `<g fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 2.6v3.8M10.1 4.4h3.8" stroke="${stroke}" stroke-width="1.9"/>
        <path d="M7.2 17.2c-2.6-2.2-2.6-6.8.8-8.2 1.8-.8 3.4.3 4 2.2.6-1.9 2.2-3 4-2.2 3.4 1.4 3.4 6 .8 8.2H7.2z"/>
        <path d="M6.8 20h10.4l-.5-2.8H7.3L6.8 20z"/>
      </g>`;
    } else {
      return '';
    }

    return `<svg class="chess-figurine-svg" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${body}</svg>`;
  }

  /**
   * Polished, layered Chess.com-style Coach Portrait SVG (`viewBox="0 0 68 68"`).
   * Supports subtle expression variants: `'positive'`, `'critical'`, and `'neutral'`.
   */
  function getCoachAvatarSvg(mood = 'neutral') {
    const mouthPath =
      mood === 'positive'
        ? 'M29.2 40.2q4.8 4.4 9.6 0'
        : mood === 'critical'
          ? 'M30.4 41.6q3.6 -1.4 7.2 0'
          : 'M29.8 40.5q4.2 3.1 8.4 0';
    const browOffset = mood === 'critical' ? -1.1 : 0;

    return `<svg viewBox="0 0 68 68" width="64" height="64" class="coach-portrait-svg" aria-hidden="true">
      <defs>
        <linearGradient id="clgrCoachBg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#433f3a"/>
          <stop offset="100%" stop-color="#2c2926"/>
        </linearGradient>
        <clipPath id="clgrCoachClip">
          <rect x="2" y="2" width="64" height="64" rx="11"/>
        </clipPath>
      </defs>
      <rect x="2" y="2" width="64" height="64" rx="11" fill="url(#clgrCoachBg)" stroke="rgba(255,255,255,0.1)" stroke-width="1.2"/>
      <g clip-path="url(#clgrCoachClip)">
        <!-- Shoulders & Chess.com Green Polo + White Collar -->
        <path d="M11 68c2.2-13.5 10.6-19.2 23-19.2S54.8 54.5 57 68H11z" fill="#6ea140"/>
        <path d="M25.5 48.8L34 57.5l8.5-8.7-3.4-1.2L34 53l-5.1-5.4z" fill="#f4f3ef"/>
        <!-- Neck & Head -->
        <rect x="30" y="42" width="8" height="8" rx="3" fill="#e2b48b"/>
        <ellipse cx="34" cy="31" rx="13" ry="14.2" fill="#f1c7a0"/>
        <!-- Ears -->
        <circle cx="20.8" cy="32" r="2.6" fill="#e6ba91"/>
        <circle cx="47.2" cy="32" r="2.6" fill="#e6ba91"/>
        <!-- Styled Hair -->
        <path d="M20.5 29c-.4-9.5 6-15.4 14.2-15.4 7.8 0 13.2 5.2 12.8 14.8-.8-4.2-3.4-6.8-7.6-7.4-3.2 1.5-7.4 2.1-12.2 1.4-3.4.9-5.6 3.1-7.2 6.6z" fill="#4a3425"/>
        <!-- Eyebrows -->
        <path d="M25.4 ${26.4 + browOffset}q3.2-1.5 6.4-.2" fill="none" stroke="#4a3425" stroke-width="1.6" stroke-linecap="round"/>
        <path d="M36.2 ${26.2 - browOffset * 0.5}q3.2-1.3 6.4.2" fill="none" stroke="#4a3425" stroke-width="1.6" stroke-linecap="round"/>
        <!-- Rounded Modern Glasses -->
        <rect x="24" y="27.6" width="8.8" height="6.8" rx="2.6" fill="rgba(255,255,255,0.14)" stroke="#262421" stroke-width="1.75"/>
        <rect x="35.2" y="27.6" width="8.8" height="6.8" rx="2.6" fill="rgba(255,255,255,0.14)" stroke="#262421" stroke-width="1.75"/>
        <path d="M32.8 30.6h2.4" stroke="#262421" stroke-width="1.6" stroke-linecap="round"/>
        <!-- Eyes -->
        <circle cx="28.5" cy="31" r="1.35" fill="#262421"/>
        <circle cx="39.5" cy="31" r="1.35" fill="#262421"/>
        <circle cx="28.9" cy="30.5" r="0.45" fill="#ffffff"/>
        <circle cx="39.9" cy="30.5" r="0.45" fill="#ffffff"/>
        <!-- Nose & Expression -->
        <path d="M34 32.2v3.3c0 .8-.7 1.2-1.5 1.2" fill="none" stroke="#cf9e76" stroke-width="1.4" stroke-linecap="round"/>
        <path d="${mouthPath}" fill="none" stroke="#5a3d2b" stroke-width="1.85" stroke-linecap="round"/>
      </g>
    </svg>`;
  }

  /**
   * Builds a smooth, overshoot-free Fritsch-Carlson monotone cubic Hermite SVG path
   * for Chess.com's Evaluation Arc chart (`linePath` + closed bottom `areaPath`).
   * @param {number[][]} pts Array of `[x, y]` coordinates sorted by ascending `x`
   * @param {number} width
   * @param {number} height
   */
  function buildMonotoneEvalSvgPath(pts, width = 400, height = 80) {
    if (!Array.isArray(pts) || pts.length === 0) {
      return { linePath: '', areaPath: '' };
    }
    if (pts.length === 1) {
      const [x, y] = pts[0];
      return {
        linePath: `M ${x.toFixed(1)} ${y.toFixed(1)}`,
        areaPath: `M 0 ${height} L ${x.toFixed(1)} ${y.toFixed(1)} L ${width} ${height} Z`
      };
    }

    const n = pts.length;
    const dx = new Array(n - 1);
    const dy = new Array(n - 1);
    const slopes = new Array(n - 1);
    for (let i = 0; i < n - 1; i++) {
      dx[i] = Math.max(1e-4, pts[i + 1][0] - pts[i][0]);
      dy[i] = pts[i + 1][1] - pts[i][1];
      slopes[i] = dy[i] / dx[i];
    }

    const tangents = new Array(n);
    tangents[0] = slopes[0];
    tangents[n - 1] = slopes[n - 2];
    for (let i = 1; i < n - 1; i++) {
      if (slopes[i - 1] * slopes[i] <= 0) {
        tangents[i] = 0;
      } else {
        tangents[i] = (slopes[i - 1] + slopes[i]) * 0.5;
      }
    }

    for (let i = 0; i < n - 1; i++) {
      if (Math.abs(slopes[i]) < 1e-6) {
        tangents[i] = 0;
        tangents[i + 1] = 0;
      } else {
        const a = tangents[i] / slopes[i];
        const b = tangents[i + 1] / slopes[i];
        const sq = a * a + b * b;
        if (sq > 9) {
          const tau = 3 / Math.sqrt(sq);
          tangents[i] = tau * a * slopes[i];
          tangents[i + 1] = tau * b * slopes[i];
        }
      }
    }

    const clampY = (y) => Math.max(1, Math.min(height - 1, y));
    let d = `M ${pts[0][0].toFixed(1)} ${clampY(pts[0][1]).toFixed(1)}`;
    for (let i = 0; i < n - 1; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      const seg = dx[i] / 3;
      const cp1x = x0 + seg;
      const cp1y = clampY(y0 + tangents[i] * seg);
      const cp2x = x1 - seg;
      const cp2y = clampY(y1 - tangents[i + 1] * seg);
      d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${x1.toFixed(1)} ${clampY(y1).toFixed(1)}`;
    }

    const areaPath = `${d} L ${pts[n - 1][0].toFixed(1)} ${height} L ${pts[0][0].toFixed(1)} ${height} Z`;
    return { linePath: d, areaPath };
  }

  /**
   * Verbatim Official Chess.com Move Classification Badge SVGs (viewBox="0 0 18 19")
   * extracted directly from Chess.com's production shared.eager.js bundle.
   */
  const OFFICIAL_BADGE_GROUPS = {
    brilliant: `<g id="Brilliant">
      <path opacity="0.3" d="M9,.5a9,9,0,1,0,9,9A9,9,0,0,0,9,.5Z"></path>
      <path fill="#26c2a3" d="M9,0a9,9,0,1,0,9,9A9,9,0,0,0,9,0Z"></path>
      <g opacity="0.2">
        <path d="M12.57,14.6a.51.51,0,0,1,0,.13.44.44,0,0,1-.08.11l-.11.08-.13,0h-2l-.13,0L10,14.84A.41.41,0,0,1,10,14.6V12.7a.32.32,0,0,1,.09-.23.39.39,0,0,1,.1-.08l.13,0h2a.31.31,0,0,1,.24.1.39.39,0,0,1,.08.1.51.51,0,0,1,0,.13Zm-.12-3.93a.17.17,0,0,1,0,.12.41.41,0,0,1-.07.11.4.4,0,0,1-.23.08H10.35a.31.31,0,0,1-.34-.31L9.86,3.9A.36.36,0,0,1,10,3.66a.23.23,0,0,1,.11-.08.27.27,0,0,1,.13,0H12.3a.32.32,0,0,1,.25.1.36.36,0,0,1,.09.24Z"></path>
        <path d="M8.07,14.6a.51.51,0,0,1,0,.13.44.44,0,0,1-.08.11l-.11.08-.13,0h-2l-.13,0-.11-.08a.41.41,0,0,1-.08-.24V12.7a.27.27,0,0,1,0-.13.36.36,0,0,1,.07-.1.39.39,0,0,1,.1-.08l.13,0h2a.31.31,0,0,1,.24.1.39.39,0,0,1,.08.1.51.51,0,0,1,0,.13ZM8,10.67a.17.17,0,0,1,0,.12.41.41,0,0,1-.07.11.4.4,0,0,1-.23.08H5.85a.31.31,0,0,1-.34-.31L5.36,3.9a.36.36,0,0,1,.09-.24.23.23,0,0,1,.11-.08.27.27,0,0,1,.13,0H7.8a.35.35,0,0,1,.25.1.36.36,0,0,1,.09.24Z"></path>
      </g>
      <g>
        <path fill="#fff" d="M12.57,14.1a.51.51,0,0,1,0,.13.44.44,0,0,1-.08.11l-.11.08-.13,0h-2l-.13,0L10,14.34A.41.41,0,0,1,10,14.1V12.2A.32.32,0,0,1,10,12a.39.39,0,0,1,.1-.08l.13,0h2a.31.31,0,0,1,.24.1.39.39,0,0,1,.08.1.51.51,0,0,1,0,.13Zm-.12-3.93a.17.17,0,0,1,0,.12.41.41,0,0,1-.07.11.4.4,0,0,1-.23.08H10.35a.31.31,0,0,1-.34-.31L9.86,3.4A.36.36,0,0,1,10,3.16a.23.23,0,0,1,.11-.08.27.27,0,0,1,.13,0H12.3a.32.32,0,0,1,.25.1.36.36,0,0,1,.09.24Z"></path>
        <path fill="#fff" d="M8.07,14.1a.51.51,0,0,1,0,.13.44.44,0,0,1-.08.11l-.11.08-.13,0h-2l-.13,0-.11-.08a.41.41,0,0,1-.08-.24V12.2a.27.27,0,0,1,0-.13.36.36,0,0,1,.07-.1.39.39,0,0,1,.1-.08l.13,0h2A.31.31,0,0,1,8,12a.39.39,0,0,1,.08.1.51.51,0,0,1,0,.13ZM8,10.17a.17.17,0,0,1,0,.12.41.41,0,0,1-.07.11.4.4,0,0,1-.23.08H5.85a.31.31,0,0,1-.34-.31L5.36,3.4a.36.36,0,0,1,.09-.24.23.23,0,0,1,.11-.08.27.27,0,0,1,.13,0H7.8a.35.35,0,0,1,.25.1.36.36,0,0,1,.09.24Z"></path>
      </g>
    </g>`,
    great: `<g id="great_find">
      <path opacity="0.3" d="M9,.5a9,9,0,1,0,9,9A9,9,0,0,0,9,.5Z"></path>
      <path fill="#749BBF" d="M9,0a9,9,0,1,0,9,9A9,9,0,0,0,9,0Z"></path>
      <g>
        <g opacity="0.2">
          <path d="M10.32,14.6a.27.27,0,0,1,0,.13.44.44,0,0,1-.08.11l-.11.08-.13,0H8l-.13,0-.11-.08a.41.41,0,0,1-.08-.24V12.7a.27.27,0,0,1,0-.13.36.36,0,0,1,.07-.1.39.39,0,0,1,.1-.08l.13,0h2a.31.31,0,0,1,.24.1.39.39,0,0,1,.08.1.51.51,0,0,1,0,.13Zm-.12-3.93a.17.17,0,0,1,0,.12.41.41,0,0,1-.07.11.4.4,0,0,1-.23.08H8.1a.31.31,0,0,1-.34-.31L7.61,3.9a.36.36,0,0,1,.09-.24.23.23,0,0,1,.11-.08.27.27,0,0,1,.13,0h2.11a.32.32,0,0,1,.25.1.36.36,0,0,1,.09.24Z"></path>
        </g>
        <path fill="#fff" d="M10.32,14.1a.27.27,0,0,1,0,.13.44.44,0,0,1-.08.11l-.11.08-.13,0H8l-.13,0-.11-.08a.41.41,0,0,1-.08-.24V12.2a.27.27,0,0,1,0-.13.36.36,0,0,1,.07-.1.39.39,0,0,1,.1-.08l.13,0h2a.31.31,0,0,1,.24.1.39.39,0,0,1,.08.1.51.51,0,0,1,0,.13Zm-.12-3.93a.17.17,0,0,1,0,.12.41.41,0,0,1-.07.11.4.4,0,0,1-.23.08H8.1a.31.31,0,0,1-.34-.31L7.61,3.4a.36.36,0,0,1,.09-.24.23.23,0,0,1,.11-.08.27.27,0,0,1,.13,0h2.11a.32.32,0,0,1,.25.1.36.36,0,0,1,.09.24Z"></path>
      </g>
    </g>`,
    best: `<g id="best">
      <path opacity="0.3" d="M9,.5a9,9,0,1,0,9,9A9,9,0,0,0,9,.5Z"></path>
      <path fill="#81B64C" d="M9,0a9,9,0,1,0,9,9A9,9,0,0,0,9,0Z"></path>
      <path opacity="0.2" d="M9,3.43a.5.5,0,0,0-.27.08.46.46,0,0,0-.17.22L7.24,7.17l-3.68.19a.52.52,0,0,0-.26.1.53.53,0,0,0-.16.23.45.45,0,0,0,0,.28.44.44,0,0,0,.15.23l2.86,2.32-1,3.56a.45.45,0,0,0,0,.28.46.46,0,0,0,.17.22.41.41,0,0,0,.26.09.43.43,0,0,0,.27-.08l3.09-2,3.09,2a.46.46,0,0,0,.53,0,.46.46,0,0,0,.17-.22.53.53,0,0,0,0-.28l-1-3.56L14.71,8.2A.44.44,0,0,0,14.86,8a.45.45,0,0,0,0-.28.53.53,0,0,0-.16-.23.52.52,0,0,0-.26-.1l-3.68-.2L9.44,3.73a.46.46,0,0,0-.17-.22A.5.5,0,0,0,9,3.43Z"></path>
      <path fill="#fff" d="M9,2.93A.5.5,0,0,0,8.73,3a.46.46,0,0,0-.17.22L7.24,6.67l-3.68.19A.52.52,0,0,0,3.3,7a.53.53,0,0,0-.16.23.45.45,0,0,0,0,.28.44.44,0,0,0,.15.23L6.15,10l-1,3.56a.45.45,0,0,0,0,.28.46.46,0,0,0,.17.22.41.41,0,0,0,.26.09.43.43,0,0,0,.27-.08l3.09-2,3.09,2a.46.46,0,0,0,.53,0,.46.46,0,0,0,.17-.22.53.53,0,0,0,0-.28l-1-3.56L14.71,7.7a.44.44,0,0,0,.15-.23.45.45,0,0,0,0-.28A.53.53,0,0,0,14.7,7a.52.52,0,0,0-.26-.1l-3.68-.2L9.44,3.23A.46.46,0,0,0,9.27,3,.5.5,0,0,0,9,2.93Z"></path>
    </g>`,
    excellent: `<g id="excellent">
      <g>
        <path opacity="0.3" d="M9,.5a9,9,0,1,0,9,9A9,9,0,0,0,9,.5Z"></path>
        <path fill="#81B64C" d="M9,0a9,9,0,1,0,9,9A9,9,0,0,0,9,0Z"></path>
      </g>
      <g opacity="0.2">
        <path d="M13.79,11.34c0-.2.4-.53.4-.94S14,9.72,14,9.58a2.06,2.06,0,0,0,.18-.83,1,1,0,0,0-.3-.69,1.13,1.13,0,0,0-.55-.2,10.29,10.29,0,0,1-2.07,0c-.37-.23,0-1.18.18-1.7S11.9,4,10.62,3.7c-.69-.17-.66.37-.78.9-.05.21-.09.43-.13.57A5,5,0,0,1,7.05,8.23a1.57,1.57,0,0,1-.42.18v4.94A7.23,7.23,0,0,1,8,13.53c.52.12.91.25,1.44.33A11.11,11.11,0,0,0,11,14a6.65,6.65,0,0,0,1.18,0,1.09,1.09,0,0,0,1-.59.66.66,0,0,0,.06-.2,1.63,1.63,0,0,1,.07-.3c.13-.28.37-.3.5-.68S13.74,11.53,13.79,11.34Z"></path>
        <path d="M5.49,8.09H4.31a.5.5,0,0,0-.5.5v4.56a.5.5,0,0,0,.5.5H5.49a.5.5,0,0,0,.5-.5V8.59A.5.5,0,0,0,5.49,8.09Z"></path>
      </g>
      <g>
        <path fill="#fff" d="M13.79,10.84c0-.2.4-.53.4-.94S14,9.22,14,9.08a2.06,2.06,0,0,0,.18-.83,1,1,0,0,0-.3-.69,1.13,1.13,0,0,0-.55-.2,10.29,10.29,0,0,1-2.07,0c-.37-.23,0-1.18.18-1.7s.51-2.12-.77-2.43c-.69-.17-.66.37-.78.9-.05.21-.09.43-.13.57A5,5,0,0,1,7.05,7.73a1.57,1.57,0,0,1-.42.18v4.94A7.23,7.23,0,0,1,8,13c.52.12.91.25,1.44.33a11.11,11.11,0,0,0,1.62.16,6.65,6.65,0,0,0,1.18,0,1.09,1.09,0,0,0,1-.59.66.66,0,0,0,.06-.2,1.63,1.63,0,0,1,.07-.3c.13-.28.37-.3.5-.68S13.74,11,13.79,10.84Z"></path>
        <path fill="#fff" d="M5.49,7.59H4.31a.5.5,0,0,0-.5.5v4.56a.5.5,0,0,0,.5.5H5.49a.5.5,0,0,0,.5-.5V8.09A.5.5,0,0,0,5.49,7.59Z"></path>
      </g>
    </g>`,
    good: `<g id="good">
      <g>
        <path opacity="0.3" d="M9,.5a9,9,0,1,0,9,9A9,9,0,0,0,9,.5Z"></path>
        <path fill="#95b776" d="M9,0a9,9,0,1,0,9,9A9,9,0,0,0,9,0Z"></path>
      </g>
      <g>
        <path opacity="0.2" d="M15.11,6.81,9.45,12.47,7.79,14.13a.39.39,0,0,1-.28.11.39.39,0,0,1-.27-.11L2.89,9.78a.39.39,0,0,1-.11-.28.39.39,0,0,1,.11-.27L4.28,7.85a.34.34,0,0,1,.12-.09l.15,0a.37.37,0,0,1,.15,0,.38.38,0,0,1,.13.09l2.69,2.68,5.65-5.65a.38.38,0,0,1,.13-.09.37.37,0,0,1,.15,0,.4.4,0,0,1,.15,0,.34.34,0,0,1,.12.09l1.39,1.38a.41.41,0,0,1,.08.13.33.33,0,0,1,0,.15.4.4,0,0,1,0,.15A.5.5,0,0,1,15.11,6.81Z"></path>
        <path fill="#fff" d="M15.11,6.31,9.45,12,7.79,13.63a.39.39,0,0,1-.28.11.39.39,0,0,1-.27-.11L2.89,9.28A.39.39,0,0,1,2.78,9a.39.39,0,0,1,.11-.27L4.28,7.35a.34.34,0,0,1,.12-.09l.15,0a.37.37,0,0,1,.15,0,.38.38,0,0,1,.13.09L7.52,10l5.65-5.65a.38.38,0,0,1,.13-.09.37.37,0,0,1,.15,0,.4.4,0,0,1,.15,0,.34.34,0,0,1,.12.09l1.39,1.38a.41.41,0,0,1,.08.13.33.33,0,0,1,0,.15.4.4,0,0,1,0,.15A.5.5,0,0,1,15.11,6.31Z"></path>
      </g>
    </g>`,
    book: `<g id="book">
      <path opacity="0.3" d="M9,.5a9,9,0,1,0,9,9A9,9,0,0,0,9,.5Z"></path>
      <path fill="#D5A47D" d="M9,0a9,9,0,1,0,9,9A9,9,0,0,0,9,0Z"></path>
      <g>
        <path opacity="0.3" isolation="isolate" d="M8.45,5.9c-1-.75-2.51-1.09-4.83-1.09H2.54v8.71H3.62a8.16,8.16,0,0,1,4.83,1.17Z"></path>
        <path opacity="0.3" isolation="isolate" d="M9.54,14.69a8.14,8.14,0,0,1,4.84-1.17h1.08V4.81H14.38c-2.31,0-3.81.34-4.84,1.09Z"></path>
        <path fill="#fff" d="M8.45,5.4c-1-.75-2.51-1.09-4.83-1.09H3V13h.58a8.09,8.09,0,0,1,4.83,1.17Z"></path>
        <path fill="#fff" d="M9.54,14.19A8.14,8.14,0,0,1,14.38,13H15V4.31h-.58c-2.31,0-3.81.34-4.84,1.09Z"></path>
      </g>
    </g>`,
    inaccuracy: `<g id="inaccuracy">
      <path opacity="0.3" d="M9,.5a9,9,0,1,0,9,9A9,9,0,0,0,9,.5Z"></path>
      <path fill="#F7C631" d="M9,0a9,9,0,1,0,9,9A9,9,0,0,0,9,0Z"></path>
      <g opacity="0.2">
        <path d="M13.66,14.8a.28.28,0,0,1,0,.13.23.23,0,0,1-.08.11.28.28,0,0,1-.11.08l-.12,0h-2l-.13,0a.27.27,0,0,1-.1-.08A.36.36,0,0,1,11,14.8V12.9a.59.59,0,0,1,0-.13.36.36,0,0,1,.07-.1l.1-.08.13,0h2a.33.33,0,0,1,.23.1.39.39,0,0,1,.08.1.28.28,0,0,1,0,.13Zm-.12-3.93a.31.31,0,0,1,0,.13.3.3,0,0,1-.07.1.3.3,0,0,1-.23.08H11.43a.31.31,0,0,1-.34-.31L10.94,4.1A.5.5,0,0,1,11,3.86l.11-.08.13,0h2.11a.35.35,0,0,1,.26.1.41.41,0,0,1,.08.24Z"></path>
        <path d="M7.65,14.82a.27.27,0,0,1,0,.12.26.26,0,0,1-.07.11l-.1.07-.13,0H5.43a.25.25,0,0,1-.12,0,.27.27,0,0,1-.1-.08.31.31,0,0,1-.09-.22V13a.36.36,0,0,1,.09-.23l.1-.07.12,0H7.32a.32.32,0,0,1,.23.09.3.3,0,0,1,.07.1.28.28,0,0,1,0,.13Zm2.2-7.17a3.1,3.1,0,0,1-.36.73A5.58,5.58,0,0,1,9,9a4.85,4.85,0,0,1-.52.49,8,8,0,0,0-.65.63,1,1,0,0,0-.27.7V11a.21.21,0,0,1,0,.12.17.17,0,0,1-.06.1.23.23,0,0,1-.1.07l-.12,0H5.53a.21.21,0,0,1-.12,0,.18.18,0,0,1-.1-.07.2.2,0,0,1-.08-.1.37.37,0,0,1,0-.12v-.35a2.68,2.68,0,0,1,.13-.84,2.91,2.91,0,0,1,.33-.66,3.38,3.38,0,0,1,.45-.55c.16-.15.33-.29.49-.42a7.84,7.84,0,0,0,.65-.64,1,1,0,0,0,.25-.67.77.77,0,0,0-.07-.34.67.67,0,0,0-.23-.27A1.16,1.16,0,0,0,6.49,6,1.61,1.61,0,0,0,6,6.11a3,3,0,0,0-.41.18,1.75,1.75,0,0,0-.29.18l-.11.09A.5.5,0,0,1,5,6.62a.31.31,0,0,1-.21-.13l-1-1.21a.3.3,0,0,1,0-.4A1.36,1.36,0,0,1,4,4.68a3.07,3.07,0,0,1,.56-.38,5.49,5.49,0,0,1,.9-.37,3.69,3.69,0,0,1,1.19-.17,3.92,3.92,0,0,1,2.3.75,2.85,2.85,0,0,1,.77.92A2.82,2.82,0,0,1,10,6.71,3,3,0,0,1,9.85,7.65Z"></path>
      </g>
      <g>
        <path fill="#fff" d="M13.66,14.3a.28.28,0,0,1,0,.13.23.23,0,0,1-.08.11.28.28,0,0,1-.11.08l-.12,0h-2l-.13,0a.27.27,0,0,1-.1-.08A.36.36,0,0,1,11,14.3V12.4a.59.59,0,0,1,0-.13.36.36,0,0,1,.07-.1l.1-.08.13,0h2a.33.33,0,0,1,.23.1.39.39,0,0,1,.08.1.28.28,0,0,1,0,.13Zm-.12-3.93a.31.31,0,0,1,0,.13.3.3,0,0,1-.07.1.3.3,0,0,1-.23.08H11.43a.31.31,0,0,1-.34-.31L10.94,3.6A.5.5,0,0,1,11,3.36l.11-.08.13,0h2.11a.35.35,0,0,1,.26.1.41.41,0,0,1,.08.24Z"></path>
        <path fill="#fff" d="M7.65,14.32a.27.27,0,0,1,0,.12.26.26,0,0,1-.07.11l-.1.07-.13,0H5.43a.25.25,0,0,1-.12,0,.27.27,0,0,1-.1-.08.31.31,0,0,1-.09-.22V12.49a.36.36,0,0,1,.09-.23l.1-.07.12,0H7.32a.32.32,0,0,1,.23.09.3.3,0,0,1,.07.1.28.28,0,0,1,0,.13Zm2.2-7.17a3.1,3.1,0,0,1-.36.73,5.58,5.58,0,0,1-.49.6A4.85,4.85,0,0,1,8.48,9a8,8,0,0,0-.65.63,1,1,0,0,0-.27.7v.22a.21.21,0,0,1,0,.12.17.17,0,0,1-.06.1.23.23,0,0,1-.1.07l-.12,0H5.53a.21.21,0,0,1-.12,0,.18.18,0,0,1-.1-.07.2.2,0,0,1-.08-.1.37.37,0,0,1,0-.12v-.35a2.68,2.68,0,0,1,.13-.84,2.91,2.91,0,0,1,.33-.66,3.38,3.38,0,0,1,.45-.55c.16-.15.33-.29.49-.42a7.84,7.84,0,0,0,.65-.64,1,1,0,0,0,.25-.67.77.77,0,0,0-.07-.34.67.67,0,0,0-.23-.27,1.16,1.16,0,0,0-.72-.24A1.61,1.61,0,0,0,6,5.61a3,3,0,0,0-.41.18A1.75,1.75,0,0,0,5.3,6l-.11.09A.5.5,0,0,1,5,6.12.31.31,0,0,1,4.74,6l-1-1.21a.3.3,0,0,1,0-.4A1.36,1.36,0,0,1,4,4.18a3.07,3.07,0,0,1,.56-.38,5.49,5.49,0,0,1,.9-.37,3.69,3.69,0,0,1,1.19-.17A3.92,3.92,0,0,1,8.93,4a2.85,2.85,0,0,1,.77.92A2.82,2.82,0,0,1,10,6.21,3,3,0,0,1,9.85,7.15Z"></path>
      </g>
    </g>`,
    mistake: `<g id="mistake">
      <g>
        <path opacity="0.3" d="M9,.5a9,9,0,1,0,9,9A9,9,0,0,0,9,.5Z"></path>
        <path fill="#FFA459" d="M9,0a9,9,0,1,0,9,9A9,9,0,0,0,9,0Z"></path>
      </g>
      <g>
        <g opacity="0.2">
          <path d="M9.92,15a.27.27,0,0,1,0,.12.41.41,0,0,1-.07.11.32.32,0,0,1-.23.09H7.7a.25.25,0,0,1-.12,0,.27.27,0,0,1-.1-.08A.31.31,0,0,1,7.39,15V13.19A.32.32,0,0,1,7.48,13l.1-.07.12,0H9.59a.32.32,0,0,1,.23.09.61.61,0,0,1,.07.1.28.28,0,0,1,0,.13Zm2.2-7.17a3.1,3.1,0,0,1-.36.73,5.58,5.58,0,0,1-.49.6,6,6,0,0,1-.52.49,8,8,0,0,0-.65.63,1,1,0,0,0-.27.7v.22a.24.24,0,0,1,0,.12.17.17,0,0,1-.06.1.3.3,0,0,1-.1.07l-.12,0H7.79l-.12,0a.3.3,0,0,1-.1-.07.26.26,0,0,1-.07-.1.37.37,0,0,1,0-.12v-.35A2.42,2.42,0,0,1,7.61,10a2.55,2.55,0,0,1,.33-.66,3.38,3.38,0,0,1,.45-.55c.16-.15.33-.29.49-.42a7.73,7.73,0,0,0,.64-.64,1,1,0,0,0,.26-.67.77.77,0,0,0-.07-.34.75.75,0,0,0-.23-.27,1.16,1.16,0,0,0-.72-.24,1.61,1.61,0,0,0-.49.07,3,3,0,0,0-.41.18,1.41,1.41,0,0,0-.29.18l-.11.09a.5.5,0,0,1-.24.06A.31.31,0,0,1,7,6.69L6,5.48a.29.29,0,0,1,0-.4,1.36,1.36,0,0,1,.21-.2,3.07,3.07,0,0,1,.56-.38,5.38,5.38,0,0,1,.89-.37A3.75,3.75,0,0,1,8.9,4a4.07,4.07,0,0,1,1.2.19,4,4,0,0,1,1.09.56,2.76,2.76,0,0,1,.78.92,2.82,2.82,0,0,1,.28,1.28A3,3,0,0,1,12.12,7.85Z"></path>
        </g>
        <path fill="#fff" d="M9.92,14.52a.27.27,0,0,1,0,.12.41.41,0,0,1-.07.11.32.32,0,0,1-.23.09H7.7a.25.25,0,0,1-.12,0,.27.27,0,0,1-.1-.08.31.31,0,0,1-.09-.22V12.69a.32.32,0,0,1,.09-.23l.1-.07.12,0H9.59a.32.32,0,0,1,.23.09.61.61,0,0,1,.07.1.28.28,0,0,1,0,.13Zm2.2-7.17a3.1,3.1,0,0,1-.36.73,5.58,5.58,0,0,1-.49.6,6,6,0,0,1-.52.49,8,8,0,0,0-.65.63,1,1,0,0,0-.27.7v.22a.24.24,0,0,1,0,.12.17.17,0,0,1-.06.1.3.3,0,0,1-.1.07l-.12,0H7.79l-.12,0a.3.3,0,0,1-.1-.07.26.26,0,0,1-.07-.1.37.37,0,0,1,0-.12v-.35a2.42,2.42,0,0,1,.13-.84,2.55,2.55,0,0,1,.33-.66,3.38,3.38,0,0,1,.45-.55c.16-.15.33-.29.49-.42a7.73,7.73,0,0,0,.64-.64,1,1,0,0,0,.26-.67.77.77,0,0,0-.07-.34A.75.75,0,0,0,9.48,6a1.16,1.16,0,0,0-.72-.24,1.61,1.61,0,0,0-.49.07A3,3,0,0,0,7.86,6a1.41,1.41,0,0,0-.29.18l-.11.09a.5.5,0,0,1-.24.06A.31.31,0,0,1,7,6.19L6,5a.29.29,0,0,1,0-.4,1.36,1.36,0,0,1,.21-.2A3.07,3.07,0,0,1,6.81,4a5.38,5.38,0,0,1,.89-.37,3.75,3.75,0,0,1,1.2-.17,4.07,4.07,0,0,1,1.2.19,4,4,0,0,1,1.09.56,2.76,2.76,0,0,1,.78.92,2.82,2.82,0,0,1,.28,1.28A3,3,0,0,1,12.12,7.35Z"></path>
      </g>
    </g>`,
    miss: `<g id="incorrect">
      <path opacity="0.3" d="M9,.5a9,9,0,1,0,9,9A9,9,0,0,0,9,.5Z"></path>
      <path fill="#fa412d" d="M9,0a9,9,0,1,0,9,9A9,9,0,0,0,9,0Z"></path>
      <g opacity="0.2">
        <path d="M14,12.51a.57.57,0,0,1,.08.13.39.39,0,0,1,0,.3.5.5,0,0,1-.08.12l-1.38,1.38a.5.5,0,0,1-.12.08l-.15,0-.15,0a.57.57,0,0,1-.13-.08L9,11.37,5.94,14.44a.57.57,0,0,1-.13.08l-.15,0-.15,0a.36.36,0,0,1-.12-.08L4,13.06a.39.39,0,0,1-.11-.27A.41.41,0,0,1,4,12.51L7.07,9.45,4,6.39a.43.43,0,0,1-.11-.28A.39.39,0,0,1,4,5.84L5.39,4.46a.39.39,0,0,1,.27-.11.43.43,0,0,1,.28.11L9,7.52l3.06-3.06a.41.41,0,0,1,.28-.11.39.39,0,0,1,.27.11L14,5.84a.36.36,0,0,1,.08.12.39.39,0,0,1,0,.3.57.57,0,0,1-.08.13L10.92,9.45Z"></path>
      </g>
      <path fill="#fff" d="M14,12a.57.57,0,0,1,.08.13.39.39,0,0,1,0,.3.5.5,0,0,1-.08.12l-1.38,1.38a.5.5,0,0,1-.12.08l-.15,0-.15,0a.57.57,0,0,1-.13-.08L9,10.87,5.94,13.94a.57.57,0,0,1-.13.08l-.15,0-.15,0a.36.36,0,0,1-.12-.08L4,12.56a.39.39,0,0,1-.11-.27A.41.41,0,0,1,4,12L7.07,9,4,5.89a.43.43,0,0,1-.11-.28A.39.39,0,0,1,4,5.34L5.39,4a.39.39,0,0,1,.27-.11A.43.43,0,0,1,5.94,4L9,7,12.06,4a.41.41,0,0,1,.28-.11.39.39,0,0,1,.27.11L14,5.34a.36.36,0,0,1,.08.12.39.39,0,0,1,0,.3.57.57,0,0,1-.08.13L10.92,9Z"></path>
    </g>`,
    blunder: `<g id="blunder">
      <path opacity="0.3" d="M9,.5a9,9,0,1,0,9,9A9,9,0,0,0,9,.5Z"></path>
      <path fill="#FA412D" d="M9,0a9,9,0,1,0,9,9A9,9,0,0,0,9,0Z"></path>
      <g opacity="0.2">
        <path d="M14.74,5.45A2.58,2.58,0,0,0,14,4.54,3.76,3.76,0,0,0,12.89,4a4.07,4.07,0,0,0-1.2-.19A3.92,3.92,0,0,0,10.51,4a5.87,5.87,0,0,0-.9.37,3,3,0,0,0-.32.2,3.46,3.46,0,0,1,.42.63,3.29,3.29,0,0,1,.36,1.47.31.31,0,0,0,.19-.06l.11-.08a2.9,2.9,0,0,1,.29-.19,3.89,3.89,0,0,1,.41-.17,1.55,1.55,0,0,1,.48-.07,1.1,1.1,0,0,1,.72.24.72.72,0,0,1,.23.26.8.8,0,0,1,.07.34,1,1,0,0,1-.25.67,7.71,7.71,0,0,1-.65.63,6.2,6.2,0,0,0-.48.43,2.93,2.93,0,0,0-.45.54,2.55,2.55,0,0,0-.33.66,2.62,2.62,0,0,0-.13.83V11a.24.24,0,0,0,0,.12.35.35,0,0,0,.17.17l.12,0h1.71l.12,0a.23.23,0,0,0,.1-.07.21.21,0,0,0,.06-.1.27.27,0,0,0,0-.12V10.8a1,1,0,0,1,.26-.7q.27-.28.66-.63A5.79,5.79,0,0,0,14.05,9a4.51,4.51,0,0,0,.48-.6,2.56,2.56,0,0,0,.36-.72,2.81,2.81,0,0,0,.14-1A2.66,2.66,0,0,0,14.74,5.45Z"></path>
        <path d="M12.38,12.65H10.5l-.12,0a.34.34,0,0,0-.18.29v1.82a.36.36,0,0,0,.08.23.23.23,0,0,0,.1.07l.12,0h1.88a.24.24,0,0,0,.12,0,.26.26,0,0,0,.11-.07.36.36,0,0,0,.07-.1.28.28,0,0,0,0-.13V13a.27.27,0,0,0,0-.12.61.61,0,0,0-.07-.1A.32.32,0,0,0,12.38,12.65Z"></path>
        <path d="M6.79,12.65H4.91l-.12,0a.34.34,0,0,0-.18.29v1.82a.36.36,0,0,0,.08.23.23.23,0,0,0,.1.07l.12,0H6.79a.24.24,0,0,0,.12,0A.26.26,0,0,0,7,15a.36.36,0,0,0,.07-.1.28.28,0,0,0,0-.13V13a.27.27,0,0,0,0-.12.61.61,0,0,0-.07-.1A.32.32,0,0,0,6.79,12.65Z"></path>
        <path d="M8.39,4.54A3.76,3.76,0,0,0,7.3,4a4.07,4.07,0,0,0-1.2-.19A3.92,3.92,0,0,0,4.92,4a5.87,5.87,0,0,0-.9.37,3.37,3.37,0,0,0-.55.38l-.21.19a.32.32,0,0,0,0,.41l1,1.2a.26.26,0,0,0,.2.12.48.48,0,0,0,.24-.06l.11-.08a2.9,2.9,0,0,1,.29-.19l.4-.17A1.66,1.66,0,0,1,6,6.06a1.1,1.1,0,0,1,.72.24.72.72,0,0,1,.23.26A.77.77,0,0,1,7,6.9a1,1,0,0,1-.26.67,7.6,7.6,0,0,1-.64.63,6.28,6.28,0,0,0-.49.43,2.93,2.93,0,0,0-.45.54,2.72,2.72,0,0,0-.33.66,2.62,2.62,0,0,0-.13.83V11a.43.43,0,0,0,0,.12.39.39,0,0,0,.08.1.18.18,0,0,0,.1.07.21.21,0,0,0,.12,0H6.72l.12,0a.23.23,0,0,0,.1-.07.36.36,0,0,0,.07-.1A.5.5,0,0,0,7,11V10.8a1,1,0,0,1,.27-.7A8,8,0,0,1,8,9.47c.18-.15.35-.31.52-.48A7,7,0,0,0,9,8.39a3.23,3.23,0,0,0,.36-.72,3.07,3.07,0,0,0,.13-1,2.66,2.66,0,0,0-.29-1.27A2.58,2.58,0,0,0,8.39,4.54Z"></path>
      </g>
      <g>
        <path fill="#fff" d="M14.74,5A2.58,2.58,0,0,0,14,4a3.76,3.76,0,0,0-1.09-.56,4.07,4.07,0,0,0-1.2-.19,3.92,3.92,0,0,0-1.18.17,5.87,5.87,0,0,0-.9.37,3,3,0,0,0-.32.2,3.46,3.46,0,0,1,.42.63,3.29,3.29,0,0,1,.36,1.47.31.31,0,0,0,.19-.06L10.37,6a2.9,2.9,0,0,1,.29-.19,3.89,3.89,0,0,1,.41-.17,1.55,1.55,0,0,1,.48-.07,1.1,1.1,0,0,1,.72.24.72.72,0,0,1,.23.26.8.8,0,0,1,.07.34,1,1,0,0,1-.25.67,7.71,7.71,0,0,1-.65.63,6.2,6.2,0,0,0-.48.43,2.93,2.93,0,0,0-.45.54,2.55,2.55,0,0,0-.33.66,2.62,2.62,0,0,0-.13.83v.35a.24.24,0,0,0,0,.12.35.35,0,0,0,.17.17l.12,0h1.71l.12,0a.23.23,0,0,0,.1-.07.21.21,0,0,0,.06-.1.27.27,0,0,0,0-.12V10.3a1,1,0,0,1,.26-.7q.27-.28.66-.63a5.79,5.79,0,0,0,.51-.48,4.51,4.51,0,0,0,.48-.6,2.56,2.56,0,0,0,.36-.72,2.81,2.81,0,0,0,.14-1A2.66,2.66,0,0,0,14.74,5Z"></path>
        <path fill="#fff" d="M12.38,12.15H10.5l-.12,0a.34.34,0,0,0-.18.29v1.82a.36.36,0,0,0,.08.23.23.23,0,0,0,.1.07l.12,0h1.88a.24.24,0,0,0,.12,0,.26.26,0,0,0,.11-.07.36.36,0,0,0,.07-.1.28.28,0,0,0,0-.13V12.46a.27.27,0,0,0,0-.12.61.61,0,0,0-.07-.1A.32.32,0,0,0,12.38,12.15Z"></path>
        <path fill="#fff" d="M6.79,12.15H4.91l-.12,0a.34.34,0,0,0-.18.29v1.82a.36.36,0,0,0,.08.23.23.23,0,0,0,.1.07l.12,0H6.79a.24.24,0,0,0,.12,0A.26.26,0,0,0,7,14.51a.36.36,0,0,0,.07-.1.28.28,0,0,0,0-.13V12.46a.27.27,0,0,0,0-.12.61.61,0,0,0-.07-.1A.32.32,0,0,0,6.79,12.15Z"></path>
        <path fill="#fff" d="M8.39,4A3.76,3.76,0,0,0,7.3,3.48a4.07,4.07,0,0,0-1.2-.19,3.92,3.92,0,0,0-1.18.17,5.87,5.87,0,0,0-.9.37,3.37,3.37,0,0,0-.55.38l-.21.19a.32.32,0,0,0,0,.41l1,1.2a.26.26,0,0,0,.2.12.48.48,0,0,0,.24-.06L4.78,6a2.9,2.9,0,0,1,.29-.19l.4-.17A1.66,1.66,0,0,1,6,5.56a1.1,1.1,0,0,1,.72.24.72.72,0,0,1,.23.26A.77.77,0,0,1,7,6.4a1,1,0,0,1-.26.67,7.6,7.6,0,0,1-.64.63,6.28,6.28,0,0,0-.49.43,2.93,2.93,0,0,0-.45.54,2.72,2.72,0,0,0-.33.66,2.62,2.62,0,0,0-.13.83v.35a.43.43,0,0,0,0,.12.39.39,0,0,0,.08.1.18.18,0,0,0,.1.07.21.21,0,0,0,.12,0H6.72l.12,0a.23.23,0,0,0,.1-.07.36.36,0,0,0,.07-.1.5.5,0,0,0,0-.12V10.3a1,1,0,0,1,.27-.7A8,8,0,0,1,8,9c.18-.15.35-.31.52-.48A7,7,0,0,0,9,7.89a3.23,3.23,0,0,0,.36-.72,3.07,3.07,0,0,0,.13-1A2.66,2.66,0,0,0,9.15,5,2.58,2.58,0,0,0,8.39,4Z"></path>
      </g>
    </g>`
  };

  function getClassificationBadgeSvg(key, size = 22) {
    const group = OFFICIAL_BADGE_GROUPS[key] || OFFICIAL_BADGE_GROUPS.good;
    return `<svg viewBox="0 0 18 19" width="${size}" height="${size}" aria-hidden="true">${group}</svg>`;
  }

  /**
   * Generates a 1:1 Chess.com unified solid SVG path (viewBox="0 0 800 800", 100 units/square)
   * with ZERO overlapping opacity seams:
   *  - Knight moves (|dc|=2,|dr|=1 or |dc|=1,|dr|=2): authentic 90-degree L-shaped bent arrow
   *    traveling 2 squares along the longer axis, turning 90 degrees at the elbow square,
   *    and terminating with a wide Chess.com arrowhead inside the target square.
   *  - All other moves: seamless flat-base Chess.com straight polygon arrow.
   * @param {number} fromCol 0..7
   * @param {number} fromRow 0..7
   * @param {number} toCol 0..7
   * @param {number} toRow 0..7
   * @param {{ scale?: number }} options
   * @returns {{ d: string, isKnight: boolean }}
   */
  function buildChessComArrowPath(fromCol, fromRow, toCol, toRow, options = {}) {
    const dc = toCol - fromCol;
    const dr = toRow - fromRow;
    if (dc === 0 && dr === 0) return { d: '', isKnight: false };

    const scale = options.scale || 1.0;
    const S = 100;
    const ox = fromCol * S + 50;
    const oy = fromRow * S + 50;
    const h = 11.5 * scale;    // Chess.com shaft half-width (23% of square)
    const H = 29 * scale;      // Chess.com arrowhead half-width (58% of square)
    const headLen = 44 * scale;
    const startOffset = 32;

    const toPath = (pts) =>
      pts
        .map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`)
        .join(' ') + ' Z';

    const isKnight =
      (Math.abs(dc) === 2 && Math.abs(dr) === 1) ||
      (Math.abs(dc) === 1 && Math.abs(dr) === 2);

    if (isKnight) {
      // Long 2-square leg first (u-axis), then 90-degree 1-square turn into target (v-axis)
      let ux, uy, vx, vy;
      if (Math.abs(dc) === 2) {
        ux = Math.sign(dc);
        uy = 0;
        vx = 0;
        vy = Math.sign(dr);
      } else {
        ux = 0;
        uy = Math.sign(dr);
        vx = Math.sign(dc);
        vy = 0;
      }

      const pt = (u, v) => [ox + u * ux + v * vx, oy + u * uy + v * vy];
      const elbowU = 2 * S;
      const tipV = S + 18;
      const baseV = tipV - headLen;

      const pts = [
        pt(startOffset, -h),
        pt(elbowU + h, -h),
        pt(elbowU + h, baseV),
        pt(elbowU + H, baseV),
        pt(elbowU, tipV),
        pt(elbowU - H, baseV),
        pt(elbowU - h, baseV),
        pt(elbowU - h, h),
        pt(startOffset, h)
      ];
      return { d: toPath(pts), isKnight: true };
    }

    // Straight arrow polygon (exact Chess.com flat-base geometry)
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

    const pts = [
      pt(sU, -h),
      pt(baseU, -h),
      pt(baseU, -H),
      pt(tipU, 0),
      pt(baseU, H),
      pt(baseU, h),
      pt(sU, h)
    ];
    return { d: toPath(pts), isKnight: false };
  }

  return {
    CHESSCOM_BOARDS_CDN,
    CHESSCOM_PIECES_CDN,
    BOARD_THEMES,
    BOARD_THEME_ALIASES,
    PIECE_SETS,
    PIECE_SET_ALIASES,
    resolveBoardThemeKey,
    resolvePieceSetKey,
    buildPieceUrlMapForSet,
    getDefaultAvatarSvg,
    getPieceSvg,
    getPieceHtml,
    NIGHT_DARK_BOARD_COLORS,
    getNightDarkBoardDataUri,
    buildNightDarkPieceUrlMap,
    getFigurineSvg,
    getCoachAvatarSvg,
    buildMonotoneEvalSvgPath,
    getClassificationBadgeSvg,
    buildChessComArrowPath
  };
});
