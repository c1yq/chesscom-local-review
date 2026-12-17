/* Compact night board editor shared across extension pages. */
(function () {
  const night = window.CLGRNight;
  window.createNightEditor = function (host, toggle, initial, onSave) {
    let model = night.options(initial);
    const buttons = [];
    host.innerHTML = `
      <div class="night-preview" aria-hidden="true"></div>
      <div class="night-choices" role="group" aria-label="Board palette"></div>
      <label class="night-level">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></svg>
        Brightness<input type="range" min="75" max="120" step="1" aria-label="Board brightness"/><output></output>
      </label>
      <details class="night-design">
        <summary>Customize board</summary>
        <div class="night-tools">
          <div class="night-colors"></div>
          <div class="night-pair"><label><input type="checkbox" class="use-colors"/> Custom colors</label>
            <label><input type="checkbox" class="use-gradient"/> Gradient</label></div>
          <div class="night-pair"><label><input type="checkbox" class="use-coords"/> Coordinates</label>
            <label>Shadow <select class="piece-shadow"><option value="off">Off</option><option value="soft">Soft</option><option value="bold">Bold</option></select></label></div>
        </div>
      </details>
      <div class="night-foot"><label><input type="checkbox"/> Keep my pieces</label>
        <button type="button" class="night-reset">Reset</button></div>`;
    const preview = host.querySelector('.night-preview');
    const slider = host.querySelector('input[type="range"]');
    const keep = host.querySelector('.night-foot input');
    const custom = host.querySelector('.use-colors');
    const gradient = host.querySelector('.use-gradient');
    const coords = host.querySelector('.use-coords');
    const shadow = host.querySelector('.piece-shadow');
    const fields = [['nightLight', 'Light', 1], ['nightDark', 'Dark', 2], ['nightMark', 'Last move', 6]];
    const colors = fields.map(([key, title, slot]) => {
      const field = document.createElement('div');
      field.innerHTML = '<span>' + title + '</span><input type="color"><input type="text" maxlength="7" spellcheck="false">';
      const [well, hex] = field.querySelectorAll('input');
      well.setAttribute('aria-label', title + ' color');
      hex.setAttribute('aria-label', title + ' hex');
      host.querySelector('.night-colors').append(field);
      function setColor(value, save) {
        const patch = { nightCustom: true, nightDarkMode: true };
        if (!model.nightCustom) {
          for (const [k, , index] of fields) patch[k] = night.themes[model.nightTheme][index];
        }
        patch[key] = value;
        if (save) commit(patch);
        else update({ ...model, ...patch });
      }
      well.oninput = () => setColor(well.value, false);
      well.onchange = () => setColor(well.value, true);
      hex.onchange = () => {
        const value = hex.value.trim().replace(/^#/, '');
        if (/^[0-9a-f]{6}$/i.test(value)) setColor('#' + value, true);
        else hex.value = well.value;
      };
      hex.onkeydown = event => {
        if (event.key === 'Enter') { event.preventDefault(); hex.blur(); }
      };
      return { key, well, hex, slot };
    });
    const output = host.querySelector('output');
    const row = host.querySelector('.night-choices');
    // Crop two ranks from the real board and use the exact game sprites.
    const demo = Array.from('rn.qk.nr.RBNK..R', (ch) => {
      const sq = document.createElement('span');
      if (ch !== '.') {
        const img = document.createElement('img');
        img.alt = '';
        img.draggable = false;
        sq.append(img);
      }
      preview.append(sq);
      return [ch, sq.firstChild];
    });
    function update(settings) {
      model = night.options(settings);
      toggle.checked = model.nightDarkMode;
      slider.value = model.nightBrightness;
      keep.checked = model.nightKeepPieces;
      custom.checked = model.nightCustom;
      gradient.checked = model.nightGradient;
      coords.checked = model.nightCoordinates;
      shadow.value = model.nightShadow;
      shadow.disabled = model.nightKeepPieces;
      for (const { key, well, hex, slot } of colors) {
        const value = model.nightCustom ? model[key] : night.themes[model.nightTheme][slot];
        if (well.value !== value) well.value = value;
        hex.value = value;
      }
      const palette = night.palette(model);
      host.style.setProperty('--swatch', palette.accent);
      host.style.setProperty('--progress', ((model.nightBrightness - 75) / 45 * 100) + '%');
      output.textContent = model.nightBrightness + '%';
      preview.style.backgroundImage = 'url("' + night.board(model) + '")';
      preview.style.setProperty('--sample-mark', palette.highlight);
      preview.classList.toggle('using-custom', model.nightKeepPieces);
      const urls = night.pieces(model);
      for (const [ch, img] of demo) {
        if (!img) continue;
        img.hidden = model.nightKeepPieces;
        if (img.getAttribute('src') !== urls[ch]) img.src = urls[ch];
      }
      for (const button of buttons) {
        button.setAttribute('aria-pressed', String(!model.nightCustom && button.dataset.theme === model.nightTheme));
      }
    }
    function commit(patch) {
      update({ ...model, ...patch });
      onSave?.(model);
    }
    for (const [id, [label, light, dark]] of Object.entries(night.themes)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.theme = id;
      btn.style.setProperty('--a', light);
      btn.style.setProperty('--b', dark);
      btn.innerHTML = '<i aria-hidden="true"></i>' + label;
      btn.addEventListener('click', () => commit({ nightTheme: id, nightCustom: false, nightDarkMode: true }));
      buttons.push(btn);
      row.append(btn);
    }
    custom.onchange = () => commit({ nightCustom: custom.checked, nightDarkMode: true });
    gradient.onchange = () => commit({ nightGradient: gradient.checked, nightDarkMode: true });
    coords.onchange = () => commit({ nightCoordinates: coords.checked, nightDarkMode: true });
    shadow.onchange = () => commit({ nightShadow: shadow.value, nightDarkMode: true });
    toggle.addEventListener('change', () => commit({ nightDarkMode: toggle.checked }));
    slider.addEventListener('input', () => update({ ...model, nightBrightness: slider.value, nightDarkMode: true }));
    slider.addEventListener('change', () => commit({ nightBrightness: slider.value, nightDarkMode: true }));
    keep.addEventListener('change', () => commit({ nightKeepPieces: keep.checked }));
    host.querySelector('.night-reset').addEventListener('click', () => commit(night.options({ nightDarkMode: model.nightDarkMode })));
    update(model);
    return { update, read: () => ({ ...model }) };
  };
})();
