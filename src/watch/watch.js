(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const local = chrome.storage.local;
  const tiles = new Map(), muted = new Set();
  let theme, favorites = [], presence = [], reading = false, checking = false;
  const put = (parent, tag, text) => {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  };
  const button = (parent, text, action) => {
    const btn = put(parent, 'button', text);
    btn.onclick = action;
    return btn;
  };
  function setTheme(settings) {
    theme = settings?.nightDarkMode ? settings : { nightTheme: 'grove' };
    for (const tile of tiles.values()) paint(tile);
  }
  function paint(tile) {
    const { card, data, flip, move } = tile;
    const board = card.querySelector('.board');
    board.style.backgroundImage = 'url("' + CLGRNight.board(theme) + '")';
    const pieces = CLGRNight.pieces(theme);
    const game = new ChessCore.ChessGame(data.fen);
    const squares = flip ? game.board.slice().reverse() : game.board;
    const mark = CLGRNight.palette(theme).highlight;
    board.replaceChildren(...squares.map((piece, i) => {
      const square = flip ? 63-i : i;
      const cell = piece ? new Image() : document.createElement('span');
      if (piece) {
        cell.alt = piece + ' ' + 'abcdefgh'[square%8] + (8-Math.floor(square/8));
        cell.src = pieces[piece];
      }
      if (move && (square === move.fromSq || square === move.toSq)) {
        cell.className = 'played';
        cell.style.backgroundColor = mark;
      }
      return cell;
    }));
    card.querySelector('.last').textContent = move ? move.san : '';
    for (const top of [true,false]) {
      const row = card.querySelector(top ? '.top' : '.bottom');
      const black = top !== flip;
      const player = black ? data.black : data.white;
      row.classList.toggle('black', black);
      row.querySelector('strong').textContent = player.name || (black ? 'Black' : 'White');
      row.querySelector('small').textContent = player.rating;
    }
    card.querySelector('.turn').textContent = data.finished ? 'Finished' :
      game.turn === 'w' ? 'White to move' : 'Black to move';
  }
  function mount(id, data) {
    let tile = tiles.get(id);
    const key = JSON.stringify(data);
    if (tile?.key === key) return;
    if (!tile) {
      const card = el('tile').content.firstElementChild.cloneNode(true);
      tile = { card, flip: false };
      card.querySelector('.flip').onclick = () => { tile.flip = !tile.flip; paint(tile); };
      card.querySelector('.visit').onclick = async () => {
        try {
          const tab = await chrome.tabs.update(id, { active: true });
          await chrome.windows.update(tab.windowId, { focused: true });
        } catch { scan(); }
      };
      tiles.set(id, tile);
      el('boards').append(card);
    }
    const before = tile.data;
    const sameGame = before && before.gameKey === data.gameKey &&
      before.white.name === data.white.name && before.black.name === data.black.name;
    if (!sameGame) tile.move = null;
    else if (before.fen !== data.fen) tile.move = ChessCore.moveBetweenPositions(before.fen, data.fen);
    Object.assign(tile, { data, key });
    paint(tile);
  }
  let sourceKey, latest = [], pendingGame;
  function show(available) {
    latest = available;
    // Keep existing boards stable when browser tabs move. Extra games stay
    // unchecked until the viewer chooses which one should fill a freed slot.
    const chosen = available.filter(({id}) => tiles.has(id) && !muted.has(id));
    for (const item of available) {
      if (muted.has(item.id) || tiles.has(item.id)) continue;
      if (chosen.length < 4) chosen.push(item);
      else muted.add(item.id);
    }
    for (const [id, tile] of tiles) {
      if (!chosen.some(item => item.id === id)) { tile.card.remove(); tiles.delete(id); }
    }
    for (const { id, data } of chosen) mount(id, data);
    if (pendingGame) {
      if (tiles.has(pendingGame.id)) {
        el('game-error').textContent = '';
        pendingGame = null;
      } else if (available.some(item => item.id === pendingGame.id)) {
        el('game-error').textContent = 'Four boards are open. Uncheck one and choose this game below.';
        pendingGame = null;
      } else if (Date.now() > pendingGame.until) {
        el('game-error').textContent = 'Could not verify this game. Check that the open tab is in spectator mode.';
        pendingGame = null;
      }
    }
    el('empty').hidden = chosen.length > 0;
    el('empty').querySelector('h2').textContent = available.length ? 'Select a game to watch' : 'Watch up to four games';
    el('empty').querySelector('p').textContent = available.length
      ? 'Choose a board in Open games to show it here.'
      : 'Open a Chess.com game as a spectator and leave its tab open. The board will appear here automatically.';
    el('count').textContent = chosen.length + ' / 4';
    const key = JSON.stringify(available.map(({id,data}) => [id,data.white.name,data.black.name,tiles.has(id)]));
    if (key === sourceKey) return;
    sourceKey = key;
    const list = el('sources');
    list.replaceChildren();
    if (!available.length) put(list, 'small', 'No spectator tabs detected.');
    for (const {id,data} of available) {
      const row = put(list, 'label', '');
      row.className = 'row';
      const box = put(row, 'input', '');
      box.type = 'checkbox';
      box.checked = tiles.has(id);
      box.disabled = !box.checked && chosen.length >= 4;
      put(row, 'span', data.white.name + ' vs ' + data.black.name);
      box.onchange = () => {
        if (box.checked) muted.delete(id);
        else muted.add(id);
        show(latest);
        el('game-error').textContent = '';
      };
    }
  }
  async function snapshot(tab) {
    try {
      const data = await Promise.race([
        chrome.tabs.sendMessage(tab.id, { type: 'WATCH_BOARD_SNAPSHOT' }),
        new Promise(resolve => setTimeout(resolve, 1900, null))
      ]);
      if (!data?.ok || !data.white || !data.black || typeof data.fen !== 'string') return;
      const [layout, turn] = data.fen.split(' ');
      const ranks = layout.split('/');
      if (!/^[wb]$/.test(turn) || ranks.length !== 8 || !ranks.every(rank =>
          /^[1-8rnbqkpRNBQKP]+$/.test(rank) &&
          [...rank].reduce((n,ch) => n + (Number(ch) || 1),0) === 8)) return;
      return {id:tab.id, data};
    } catch { /* Tab closed, loading or not yet injected. */ }
  }
  async function scan() {
    if (reading || document.hidden) return;
    reading = true;
    try {
      const tabs = await chrome.tabs.query({url:'https://*.chess.com/*', currentWindow:true});
      const candidates = tabs.filter(t => !t.discarded &&
        /^\/(watch|tv|events|live|game|daily|play\/online|play\/arena|tournaments?)(\/|$)/.test(new URL(t.url).pathname));
      const open = new Set(candidates.map(t => t.id));
      for (const id of muted) if (!open.has(id)) muted.delete(id);
      const rows = (await Promise.all(candidates.map(snapshot))).filter(Boolean);
      show(rows);
      el('sync').textContent = rows.length ? 'Updated ' + new Date().toLocaleTimeString() : 'Watching for games';
    } catch {
      show([]);
      el('sync').textContent = 'Could not check tabs';
    } finally { reading = false; }
  }
  async function openGame(id) {
    if (!/^\d{5,18}$/.test(id)) return;
    try {
      const url = 'https://www.chess.com/game/live/' + id;
      const tabs = await chrome.tabs.query({ currentWindow:true, url:'https://*.chess.com/*' });
      const tab = tabs.find(t => /^\/(?:game\/live|live\/game)\/(\d+)\/?$/.exec(new URL(t.url).pathname)?.[1] === id);
      const source = tab || await chrome.tabs.create({ url, active:false });
      muted.delete(source.id);
      pendingGame = { id: source.id, until: Date.now() + 15000 };
      el('game-error').textContent = 'Game tab opened. Waiting for spectator verification.';
      await scan();
    } catch { el('game-error').textContent = 'Could not open this game.'; }
  }
  el('add-game').onsubmit = event => {
    event.preventDefault();
    const match = /^(?:https:\/\/(?:www\.)?chess\.com\/(?:game\/live|live\/game)\/)?(\d{5,18})\/?(?:[?#].*)?$/i.exec(el('game-url').value.trim());
    if (!match) { el('game-error').textContent = 'Enter a Chess.com live game link or numeric ID.'; return; }
    el('game-url').value = '';
    openGame(match[1]);
  };
  function renderFavorites() {
    const list = el('favorites');
    list.replaceChildren();
    if (!favorites.length) put(list, 'small', 'Add a player to see when they are playing.');
    for (const name of favorites) {
      const row = put(list,'div','');
      row.className = 'row';
      put(row,'span',name);
      const info = presence.find(p => p.name === name && Date.now() - p.time < 125000);
      if (info?.game) button(row,'Watch live',() => openGame(info.game)).className = 'live';
      else put(row,'small', !info ? (checking ? 'Checking…' : 'Not checked') : info.unavailable ? 'Unavailable' : 'No live game');
      const remove = button(row,'×',async () => {
        await local.set({watchFavorites:favorites.filter(n => n !== name)});
        el('message').textContent = '';
      });
      remove.setAttribute('aria-label','Remove '+name);
    }
  }
  async function checkFavorites(manual = false) {
    if (document.hidden || checking || !favorites.length) return;
    checking = true;
    const requested = favorites;
    renderFavorites();
    try {
      const res = await chrome.runtime.sendMessage({type:'CHECK_FAVORITES', manual});
      if (!res?.ok) throw Error();
    } catch { el('message').textContent = 'Could not reach the watch service. Try Refresh.'; }
    finally {
      checking = false;
      renderFavorites();
      if (requested !== favorites) checkFavorites();
    }
  }
  el('follow').onsubmit = async event => {
    event.preventDefault();
    const name = el('username').value.trim().replace(/^@/,'').toLowerCase();
    const msg = el('message');
    if (!/^[a-z0-9_-]{2,40}$/.test(name)) { msg.textContent = 'Enter a Chess.com username.'; return; }
    if (favorites.includes(name)) { msg.textContent = 'Already on your list.'; return; }
    if (favorites.length >= 8) { msg.textContent = 'You can follow up to eight players.'; return; }
    await local.set({watchFavorites:[...favorites,name]});
    el('username').value = '';
    msg.textContent = '';
  };
  el('alerts').onchange = async event => {
    const toggle = event.target;
    toggle.disabled = true;
    try {
      if (toggle.checked && !await chrome.permissions.request({permissions:['notifications']})) throw Error();
      await local.set({watchAlerts:toggle.checked});
      el('message').textContent = toggle.checked ? 'Alerts enabled for your favorites.' : 'Alerts off.';
    } catch {
      toggle.checked = false;
      el('message').textContent = 'Allow notifications to receive game alerts.';
    } finally { toggle.disabled = false; }
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.reviewSettings) setTheme(changes.reviewSettings.newValue);
    if (changes.watchAlerts) el('alerts').checked = !!changes.watchAlerts.newValue;
    if (changes.watchPresence) presence = changes.watchPresence.newValue || [];
    if (changes.watchFavorites) {
      favorites = changes.watchFavorites.newValue || [];
      checkFavorites();
    }
    if (changes.watchFavorites || changes.watchPresence) renderFavorites();
  });
  chrome.permissions.onRemoved.addListener(({permissions}) => {
    if (permissions?.includes('notifications')) el('alerts').checked = false;
  });
  const refresh = () => { scan(); checkFavorites(); };
  el('refresh').onclick = async () => {
    const button = el('refresh');
    button.disabled = true;
    button.textContent = 'Checking…';
    try { await Promise.all([scan(), checkFavorites(true)]); }
    finally { button.textContent = 'Refresh'; button.disabled = false; }
  };
  function focusSection() {
    const target = location.hash;
    // Consume the shortcut so opening it again keeps the current board selection.
    if (target) history.replaceState(null, '', location.pathname);
    if (target === '#players') {
      el('username').focus({ preventScroll: true });
      el('favorite-panel').scrollIntoView({ block: 'nearest' });
    } else {
      el('username').blur();
      window.scrollTo(0, 0);
    }
  }
  window.addEventListener('hashchange', focusSection);
  window.addEventListener('load', () => requestAnimationFrame(focusSection), { once: true });
  document.addEventListener('visibilitychange',refresh);
  local.get(['reviewSettings','watchFavorites','watchPresence','watchAlerts']).then(async data => {
    favorites = data.watchFavorites || [];
    presence = data.watchPresence || [];
    el('alerts').checked = data.watchAlerts === true && await chrome.permissions.contains({permissions:['notifications']});
    setTheme(data.reviewSettings);
    renderFavorites();
    refresh();
    setInterval(scan, 2500);
    setInterval(() => checkFavorites(), 60000);
  });
})();
