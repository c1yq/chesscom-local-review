/* Local night themes. Shared by the popup, isolated content script and both studios. */
(function (root) {
  'use strict';
  const themes = {
    lunar:  ['Lunar',  '#788fa9', '#30445e', '#97caff', '#c4dcf6', '#0d192b', '#ffcc73'],
    grove:  ['Grove',  '#779b90', '#284943', '#80dfc2', '#c2eadb', '#0b211f', '#f8d887'],
    iris:   ['Iris',   '#9288ac', '#443b61', '#c4aeff', '#e4d8ff', '#1d1535', '#ffbb91'],
    copper: ['Copper', '#ac8c75', '#513d38', '#ffc49a', '#f5dac7', '#291b1c', '#9be5e1'],
    slate:  ['Slate',  '#5d6675', '#272c35', '#b7c8df', '#cfd6e2', '#11161f', '#f2cb7c']
  };
  const color = (value, fallback) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
    ? value.toLowerCase() : fallback;
  function options(s = {}) {
    const theme = Object.hasOwn(themes, s.nightTheme) ? s.nightTheme : 'lunar';
    const preset = themes[theme];
    return {
      nightDarkMode: s.nightDarkMode === true,
      nightTheme: theme,
      nightCustom: s.nightCustom === true,
      nightLight: color(s.nightLight, preset[1]),
      nightDark: color(s.nightDark, preset[2]),
      nightMark: color(s.nightMark, preset[6]),
      nightGradient: s.nightGradient !== false,
      nightCoordinates: s.nightCoordinates !== false,
      nightShadow: ['off', 'soft', 'bold'].includes(s.nightShadow) ? s.nightShadow : 'soft',
      nightBrightness: Math.min(120, Math.max(75, Math.round(Number(s.nightBrightness) || 100))),
      nightKeepPieces: s.nightKeepPieces === true
    };
  }
  function shade(hex, factor) {
    return '#' + hex.slice(1).match(/../g).map((part) =>
      Math.min(255, Math.round(parseInt(part, 16) * factor)).toString(16).padStart(2, '0')
    ).join('');
  }
  function palette(settings) {
    const o = options(settings);
    const [label, a, b, accent, rim, ink, presetMark] = themes[o.nightTheme];
    const name = o.nightCustom ? 'Custom' : label;
    const mark = o.nightCustom ? o.nightMark : presetMark;
    const light = shade(o.nightCustom ? o.nightLight : a, o.nightBrightness / 100);
    const dark = shade(o.nightCustom ? o.nightDark : b, o.nightBrightness / 100);
    function contrast(hex) {
      const [r, g, b] = hex.slice(1).match(/../g).map(part => parseInt(part, 16));
      return .299 * r + .587 * g + .114 * b < 126 ? '#f5f8ff' : '#09121b';
    }
    return { name, light, dark, accent, rim, ink, coordLight: contrast(light), coordDark: contrast(dark),
      highlight: mark + '72', mark };
  }
  function svgUri(svg) {
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  let lastBoard;
  function board(settings) {
    const { light, dark } = palette(settings);
    const shaded = options(settings).nightGradient;
    const key = light + dark + shaded;
    if (lastBoard?.key === key) return lastBoard.uri;
    // One light source across the board. No seams at fractional zoom.
    const gradient = (id, color) => !shaded
      ? '<linearGradient id="' + id + '"><stop stop-color="' + color + '"/></linearGradient>'
      :
      '<linearGradient id="' + id + '" x2=".28" y2="1"><stop stop-color="' + shade(color, 1.055) +
      '"/><stop offset=".48" stop-color="' + color + '"/><stop offset="1" stop-color="' + shade(color, .935) + '"/></linearGradient>';
    const uri = svgUri('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800">' +
      '<defs>' + gradient('a', light) + gradient('b', dark) +
      '<pattern id="grid" width="200" height="200" patternUnits="userSpaceOnUse">' +
      '<path fill="white" d="M0 0h100v100H0zM100 100h100v100H100z"/></pattern>' +
      '<mask id="light"><rect width="800" height="800" fill="url(#grid)"/></mask></defs>' +
      '<rect width="800" height="800" fill="url(#b)"/><rect width="800" height="800" fill="url(#a)" mask="url(#light)"/></svg>');
    lastBoard = { key, uri };
    return uri;
  }

  // Geometry, engraving and reflected light share a single coordinate system.
  // Keep the outlines continuous, including where a crown meets its base.
  const shapes = {
    p: {
      body: 'M18 49C23.8 43.1 26 37.4 26 32C22.8 31.7 22.8 27.3 26.6 26.8A10 10 0 1 1 37.4 26.8C41.2 27.3 41.2 31.7 38 32C38 37.4 40.2 43.1 46 49Z',
      line: 'M26 32H38M26.6 26.8H37.4',
      gloss: 'M25.6 17.4Q26 13 30.7 11.6M28.7 35Q28.2 40 25 44.6'
    },
    r: {
      body: 'M16.5 49L20 43L21.8 26L15.5 21V10H23.5V16H28V10H36V16H40.5V10H48.5V21L42.2 26L44 43L47.5 49Z',
      line: 'M16 21H48M22 26H42M20 43H44M26 30L25.1 39',
      gloss: 'M18.5 12.5V18M30.6 12.5V18M43.2 12.5V18M29.5 30L28.7 39'
    },
    n: {
      body: 'M15.5 49C17.9 37 32 37.5 32.6 25.9C30.4 28 26.8 28.7 24.2 31L20.8 34C18.6 35.8 16.4 35.2 14.8 34L10.9 30.5Q9.2 28.7 10.9 26.4L19.6 15.6L19.1 7.7Q23.7 8.6 27.3 12Q30.2 8.2 34.1 6.7L34.6 12.4C47 16.5 50 32.2 47.8 49Z',
      line: 'M35 16C43.4 21.6 44.5 34.2 43.1 43M32.6 25.9Q34 24.5 34.6 22M23.2 20.5L26.8 19M14.4 28.8L15.8 27.5',
      gloss: 'M16 24L21 18M21.5 44.7C25 39.3 35 37.3 36.3 29'
    },
    b: {
      body: 'M15 49Q24.3 44.7 24.7 37C14.3 31.4 17.6 22.3 29.4 13A4.1 4.1 0 1 1 34.6 13C46.4 22.3 49.7 31.4 39.3 37Q39.7 44.7 49 49Z',
      line: 'M37.7 15.8L29.1 27.4M22 35H42M24.3 40H39.7',
      gloss: 'M22.8 28.6Q22.2 24.8 29 18.9M26 44H38'
    },
    q: {
      body: 'M16 49C21 42 19 36 16.5 31L9 16.5L21.9 27.5L19.6 11.8L28.2 25.6L32 8L35.8 25.6L44.4 11.8L42.1 27.5L55 16.5L47.5 31C45 36 43 42 48 49Z',
      line: 'M17.7 33.6Q32 29.5 46.3 33.6M19.2 39Q32 35.5 44.8 39M19 44.1Q32 41.7 45 44.1',
      gloss: 'M22.5 34.8Q29 33.4 35 33.8M22 46Q29 45 35 45.3',
      jewels: [[9,16.5],[19.6,11.8],[32,8],[44.4,11.8],[55,16.5]]
    },
    k: {
      body: 'M16.7 49L18 38.3C.6 24.1 17.8 12.4 27.5 23.7L25.8 17.5H30V12.8H26V9H30V5H34V9H38V12.8H34V17.5H38.2L36.5 23.7C46.2 12.4 63.4 24.1 46 38.3L47.3 49Z',
      line: 'M27.5 23.7L32 32L36.5 23.7M30 17.5H34M18 38.3Q32 33.8 46 38.3M17.5 43.5Q32 39.5 46.5 43.5',
      gloss: 'M14.8 28.8C13.2 24.3 18.6 21.2 22.7 23.4M39.7 25.8Q43 22 47 23.1M21 45.6Q28 43.8 35 44.1'
    }
  };
  const sets = new Map();
  function pieces(settings) {
    const { nightTheme, nightShadow } = options(settings);
    const key = nightTheme + nightShadow;
    if (sets.has(key)) return { ...sets.get(key) };
    const { ink, rim } = palette(settings);
    const map = {};
    for (const ch of 'PNBRQKpnbrqk') {
      const white = ch === ch.toUpperCase();
      const { body, line, gloss, jewels = [] } = shapes[ch.toLowerCase()];
      const stroke = white ? '#101828' : rim;
      const shine = white ? '#fff' : shade(rim, .43);
      const fill = white ? '#f4f7fc' : shade(ink, 1.6);
      const base = white ? shade(rim, .86) : shade(ink, .56);
      const pedestal = ch.toLowerCase() === 'p'
        ? 'M20.5 48H43.5Q45 48 46 49.5L49 54Q50.3 57 47 57H17Q13.7 57 15 54L18 49.5Q19 48 20.5 48Z'
        : 'M18 48H46Q48 48 49.5 50L53 54Q54.6 57 51 57H13Q9.4 57 11 54L14.5 50Q16 48 18 48Z';
      // Supply a large intrinsic size for consumers that decode before sizing.
      // SVG stays vector at all zoom levels. Avoid bitmap filters on the result.
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 64 64" shape-rendering="geometricPrecision">
        <defs>
          <linearGradient id="stone" gradientUnits="userSpaceOnUse" x1="20" y1="11" x2="42" y2="49">
            <stop stop-color="${shine}"/><stop offset=".44" stop-color="${fill}"/><stop offset="1" stop-color="${base}"/>
          </linearGradient>
          <linearGradient id="foot" x2="0" y2="1">
            <stop stop-color="${fill}"/><stop offset="1" stop-color="${base}"/>
          </linearGradient>
        </defs>
        <ellipse cx="32" cy="56.8" rx="21" ry="3" fill="#060b17" opacity="${nightShadow === 'off' ? 0 : nightShadow === 'bold' ? .62 : .24}"/>
        <g fill="url(#stone)" stroke="${stroke}" stroke-width="${white ? 2.1 : 1.9}" stroke-linecap="round" stroke-linejoin="round">
          <path d="${body}"/>
          ${jewels.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.85"/>`).join('')}
          <path d="${line}" fill="none" stroke-width="1.75" opacity=".88"/>
          <path d="${pedestal}" fill="url(#foot)"/>
          <path d="${gloss}M20 51H44" fill="none" stroke="${white ? '#fff' : rim}" stroke-width="1.4" opacity="${white ? .84 : .47}"/>
        </g>
      </svg>`;
      map[ch] = svgUri(svg.replace(/>\s+</g, '><'));
    }
    sets.set(key, map);
    return { ...map };
  }

  function apply(rootEl, settings) {
    const opts = options(settings);
    const colors = palette(opts);
    if (opts.nightDarkMode && !opts.nightCoordinates) rootEl.dataset.nightHideCoords = 'true';
    else delete rootEl.dataset.nightHideCoords;
    if (opts.nightDarkMode) rootEl.dataset.night = opts.nightTheme;
    else delete rootEl.dataset.night;
    for (const key of ['accent','ink','rim','mark','coordLight','coordDark']) {
      rootEl.style.setProperty('--night-' + key, colors[key]);
    }
    return colors;
  }

  const api = { options, palette, board, pieces, apply, themes };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CLGRNight = api;
})(globalThis);
