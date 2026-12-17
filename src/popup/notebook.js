/* Replay only the main line of a finished game. The page FEN is a cursor,
 * never an independent source of positions or castling/en-passant rights. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../review/js/chess.js'));
  else root.PositionNotebook = factory(root.ChessCore);
})(globalThis, function (core) {
  'use strict';
  const { ChessGame, parsePgn } = core;
  const limit = 100;
  const normalized = value => String(value || '').trim().replace('½-½', '1/2-1/2');

  function positions(payload, boardFen) {
    const result = normalized(payload?.result);
    if (payload?.isFinished !== true || !['1-0', '0-1', '1/2-1/2'].includes(result)) return null;
    const game = parsePgn(payload.pgn);
    if (!game.moves.length || normalized(game.result) !== result ||
        (game.headers.Result && normalized(game.headers.Result) !== result)) return null;

    const players = [payload.players?.white?.username || game.headers.White || 'White',
      payload.players?.black?.username || game.headers.Black || 'Black'].join(' vs ');
    const line = [{ fen: game.startFen, label: 'Starting position', players }];
    for (const move of game.moves) {
      const prefix = move.moveNumber + (move.color === 'b' ? '... ' : '. ');
      line.push({ fen: move.fenAfter, label: 'After ' + prefix + move.san, players });
    }
    const moveCount = new Set(game.moves.map(move => move.moveNumber)).size;
    const parts = String(boardFen || '').trim().split(/\s+/);
    const exact = line.findIndex(item => item.fen === parts.join(' '));
    if (exact >= 0) return { line, moveCount, index: exact };
    // Some boards omit clocks or normalize en passant. Never guess which
    // occurrence the viewer meant in a repeated position.
    const matches = line.filter(({ fen }) => {
      const fields = fen.split(' ');
      return fields[0] === parts[0] && fields[1] === parts[1] &&
        (!parts[5] || fields[5] === parts[5]);
    });
    return { line, moveCount, index: matches.length === 1 ? line.indexOf(matches[0]) : -1 };
  }

  function samePosition(a, b) {
    return a?.fen === b.fen && a.players === b.players;
  }

  function upsert(entries, item, note) {
    const others = entries.filter(row => !samePosition(row, item));
    if (others.length >= limit) throw new Error('Notebook full. Remove a position to save another.');
    return [{ ...item, note: note.trim().slice(0, 280) }, ...others];
  }

  function board(fen, orientation) {
    const game = new ChessGame(fen);
    const pieces = window.CLGRNight.pieces({ nightTheme: 'grove' });
    const grid = document.createElement('div');
    grid.className = 'note-board';
    grid.setAttribute('aria-hidden', 'true');
    for (const ch of (orientation ? orientation === 'black' : game.turn === 'b') ? game.board.slice().reverse() : game.board) {
      const cell = document.createElement('span');
      if (ch) {
        const img = new Image();
        img.src = pieces[ch];
        img.alt = '';
        cell.append(img);
      }
      grid.append(cell);
    }
    return grid;
  }

  function init(openPage) {
    const el = id => document.getElementById(id);
    const panel = el('notebook');
    const picker = el('position-picker');
    const note = el('position-note');
    const save = el('save-position');
    const prev = el('prev-position');
    const next = el('next-position');
    const copy = el('copy-position');
    const manual = el('manual-fen');
    const list = el('saved-positions');
    const search = el('search-positions');
    const status = el('notebook-status');
    const launch = el('open-notebook');
    const quick = el('bookmark-position');
    let current = null, entries = [], line = [], selected = null, busy = false;
    // Drafts stay in this popup only; only the Save button writes a note.
    const drafts = new Map();
    const keyOf = item => JSON.stringify([item.players, item.fen]);
    note.oninput = () => {
      if (!selected) return;
      drafts.set(keyOf(selected), note.value);
      status.textContent = 'Unsaved note. Save before closing the popup.';
    };
    const read = async () => {
      const { positionNotebook } = await chrome.storage.local.get(['positionNotebook']);
      return Array.isArray(positionNotebook) ? positionNotebook : [];
    };
    let copyTimer;
    function updateControls() {
      const index = picker.value === '' ? -1 : Number(picker.value);
      prev.disabled = busy || index <= 0;
      next.disabled = busy || index < 0 || index >= line.length - 1;
      picker.disabled = busy;
      // A saved position can belong to a different game. Only stepping
      // requires a match in the active game's move list.
      copy.disabled = !selected;
      if (picker.options.length) {
        picker.options[0].textContent = selected && index < 0 ? 'Saved position' : 'Choose a move…';
      }
      clearTimeout(copyTimer);
      copy.textContent = 'Copy FEN';
      manual.hidden = true;
      manual.value = '';
    }
    function step(delta) {
      if (picker.value === '' || busy) return;
      const index = Number(picker.value) + delta;
      if (!line[index]) return;
      picker.value = String(index);
      choose(line[index]);
    }
    prev.onclick = () => step(-1);
    next.onclick = () => step(1);
    copy.onclick = async () => {
      const item = selected;
      if (!item || copy.disabled) return;
      try {
        await navigator.clipboard.writeText(item.fen);
        if (item !== selected) return;
        manual.hidden = true;
        copy.textContent = 'Copied!';
        clearTimeout(copyTimer);
        copyTimer = setTimeout(() => { copy.textContent = 'Copy FEN'; }, 1400);
      } catch {
        if (item !== selected) return;
        clearTimeout(copyTimer);
        copy.textContent = 'Copy FEN';
        manual.value = item.fen;
        manual.hidden = false;
        manual.select();
      }
    };
    function choose(item) {
      selected = item;
      updateControls();
      const previous = entries.find(row => samePosition(row, item));
      const draft = drafts.get(keyOf(item));
      note.value = draft ?? previous?.note ?? '';
      save.textContent = previous ? 'Update note' : 'Save position';
      el('note-preview').replaceChildren(board(item.fen));
      el('note-players').textContent = item.players;
      el('note-turn').textContent = item.fen.split(' ')[1] === 'b' ? 'Black to move' : 'White to move';
      el('note-form').hidden = false;
      status.textContent = draft === undefined ? '' : 'Unsaved note. Save before closing the popup.';
    }
    async function change(update, message, item, removing = false) {
      if (busy) return;
      busy = true;
      updateControls();
      save.disabled = true;
      note.readOnly = true;
      try {
        const next = update(await read());
        await chrome.storage.local.set({ positionNotebook: next });
        entries = next;
        drafts.delete(keyOf(item));
        if (removing && selected && samePosition(selected, item)) {
          selected = null;
          note.value = '';
          picker.value = '';
          el('note-form').hidden = true;
        }
        if (!removing || !entries.length) search.value = '';
        if (selected) save.textContent = entries.some(row => samePosition(row, selected)) ? 'Update note' : 'Save position';
        render();
        status.textContent = message;
      } catch (error) {
        status.textContent = error.message || 'Could not save your notebook.';
      } finally {
        save.disabled = false;
        note.readOnly = false;
        busy = false;
        updateControls();
      }
    }
    function render(count = 8) {
      const query = search.value.toLowerCase().trim();
      const shown = entries.filter(item => item && [item.players, item.label, item.note].join(' ').toLowerCase().includes(query));
      el('note-count').textContent = entries.length + ' / ' + limit;
      list.replaceChildren();
      search.hidden = !entries.length;
      if (!shown.length) {
        list.textContent = query ? 'No matching positions.' : current
          ? 'Your saved positions will appear here.'
          : 'Open a finished game on Chess.com to save a position and add a note.';
      }
      for (const item of shown.slice(0, count)) {
        const row = el('position-row').content.firstElementChild.cloneNode(true);
        try {
          if (typeof item.fen !== 'string') continue;
          row.prepend(board(item.fen));
        } catch { continue; }
        row.querySelector('strong').textContent = item.label;
        row.querySelector('small').textContent = item.players;
        row.querySelector('p').textContent = item.note;
        const open = row.querySelector('.note-open');
        open.hidden = !el('toggle-free-analysis').checked;
        open.onclick = async () => {
          try { await openPage('src/review/review.html?fen=' + encodeURIComponent(item.fen)); }
          catch { status.textContent = 'Could not open Review Studio.'; }
        };
        row.querySelector('.note-copy').onclick = async event => {
          const btn = event.currentTarget;
          if (btn.disabled) return;
          btn.disabled = true;
          try {
            await navigator.clipboard.writeText(item.fen);
            btn.textContent = 'Copied';
            setTimeout(() => { btn.textContent = 'Copy FEN'; }, 1400);
          } catch {
            const field = document.createElement('input');
            field.readOnly = true;
            field.value = item.fen;
            field.setAttribute('aria-label', 'Copy FEN manually');
            field.style.gridColumn = '1 / -1';
            row.append(field);
            field.select();
            btn.hidden = true;
          } finally {
            btn.disabled = false;
          }
        };
        row.querySelector('.note-edit').onclick = () => {
          const idx = line.findIndex(p => samePosition(p, item));
          picker.value = idx < 0 ? '' : String(idx);
          choose(item);
          note.focus();
          window.scrollTo(0, 0);
        };
        const remove = row.querySelector('.note-remove');
        remove.onclick = () => {
          if (remove.textContent !== 'Confirm') {
            remove.textContent = 'Confirm';
            remove.onblur = () => { remove.textContent = 'Remove'; };
            return;
          }
          change(rows => rows.filter(row => !samePosition(row, item)), 'Position removed.', item, true);
        };
        list.append(row);
      }
      if (shown.length > count) {
        const more = document.createElement('button');
        more.className = 'note-more';
        more.type = 'button';
        more.textContent = 'Show more (' + (shown.length - count) + ' remaining)';
        more.onclick = () => render(count + 8);
        list.append(more);
      }
    }
    let resume = null;
    function setGame(payload, fen) {
      current = null;
      if (payload) {
        try { current = positions(payload, fen); } catch { /* No reliable main line. */ }
      }
      quick.hidden = !current;
      return current;
    }
    function show(capture) {
      panel.hidden = false;
      el('home-menu').hidden = true;
      window.scrollTo(0, 0);
      search.value = '';
      line = [];
      selected = null;
      el('note-form').hidden = true;
      picker.hidden = true;
      status.textContent = '';
      render();
      if (current) {
        const data = current;
        line = data.line;
        picker.replaceChildren(new Option('Choose a move…', ''));
        line.forEach((item, index) => picker.add(new Option(item.label, String(index))));
        picker.hidden = false;
        if (data.index >= 0 && (capture || !entries.length)) {
          picker.value = String(data.index);
          choose(line[data.index]);
        } else if (capture) {
          status.textContent = 'Choose a move above to confirm which position to save.';
        }
      }
      if (!capture && resume && drafts.has(keyOf(resume))) {
        const index = line.findIndex(item => samePosition(item, resume));
        picker.value = index < 0 ? '' : String(index);
        choose(resume);
      }
      updateControls();
      el('close-notebook').focus({ preventScroll: true });
    }
    picker.onchange = () => {
      if (picker.value !== '') choose(line[Number(picker.value)]);
      else { selected = null; updateControls(); el('note-form').hidden = true; status.textContent = ''; }
    };
    save.onclick = () => {
      if (!selected) return;
      const item = selected, text = note.value;
      change(rows => upsert(rows, item, text), 'Saved on this device.', item);
    };
    search.oninput = () => render();
    launch.onclick = quick.onclick = async event => {
      const capture = event.currentTarget === quick;
      try { entries = await read(); show(capture); }
      catch { el('popup-error').textContent = 'Could not open your notebook.'; el('popup-error').classList.remove('hidden'); }
    };
    el('close-notebook').onclick = () => {
      resume = selected;
      panel.hidden = true;
      el('home-menu').hidden = false;
      window.scrollTo(0, 0);
      launch.focus({ preventScroll: true });
    };
    return { setGame };
  }
  return { positions, upsert, init, board };
});
