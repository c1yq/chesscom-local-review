/* Favorite players use the same public game signals as Auto-Watch.
   This worker never reads positions or starts an engine. */
(() => {
  'use strict';
  const alarm = 'clgr-favorites';
  const { liveId, topId } = typeof module !== 'undefined' && module.exports
    ? require('../live-games.js') : globalThis.CLGRLiveGames;
  function names(list) {
    return [...new Set((Array.isArray(list) ? list : [])
      .filter(n => typeof n === 'string' && /^[a-z0-9_-]{2,40}$/i.test(n))
      .map(n => n.toLowerCase()))].slice(0, 8);
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { names, liveId, topId };
    return;
  }
  const store = chrome.storage.local;
  const getSettings = () => store.get(['watchFavorites','watchAlerts']);
  async function json(path) {
    const res = await fetch('https://www.chess.com' + path, {
      credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(6000)
    });
    if (!res.ok) throw Error(String(res.status));
    return res.json();
  }
  let pending;
  function refresh(manual = false) {
    if (!pending) pending = poll(manual).finally(() => { pending = null; });
    return pending;
  }
  async function poll(manual) {
    const { watchFavorites, watchPresence = [], watchNotified = [] } = await store.get(
      ['watchFavorites','watchPresence','watchNotified']);
    const players = names(watchFavorites);
    if (!players.length) return;
    let feed;
    const rows = await Promise.all(players.map(async name => {
      const old = watchPresence.find(row => row.name === name);
      // Let the viewer check for a rematch without waiting for the normal
      // poll, while coalescing rapid clicks and concurrent watch rooms.
      if (old && Date.now() - old.time < (manual ? 5000 : 30000)) return old;
      const row = { name, time: Date.now(), game: null, uuid: old?.uuid || null };
      try {
        if (!row.uuid || Date.now() - (old?.resolved || 0) > 86400000) {
          const user = await json('/callback/user/popup/' + encodeURIComponent(name));
          if (typeof user?.uuid !== 'string' || !user.uuid.trim()) throw Error('profile');
          row.uuid = user.uuid.trim();
          row.resolved = Date.now();
        } else row.resolved = old.resolved;
        const data = await json('/service/presence/users?ids=' + encodeURIComponent(row.uuid));
        if (!Array.isArray(data?.users)) throw Error('presence');
        row.game = liveId(data, row.uuid);
      } catch {
        row.unavailable = true;
      }
      if (!row.game) {
        feed ||= json('/service/gamelist/top?limit=150&from=0').catch(() => []);
        row.game = topId(await feed, name);
      }
      return row;
    }));
    const current = await getSettings();
    const active = names(current.watchFavorites);
    const valid = rows.filter(row => active.includes(row.name));
    await store.set({ watchPresence: valid });
    if (!current.watchAlerts || !chrome.notifications ||
        !await chrome.permissions.contains({ permissions: ['notifications'] })) return;
    const sent = new Set(watchNotified);
    for (const row of valid) {
      if (!row.game || sent.has(row.game)) continue;
      const players = valid.filter(other => other.game === row.game).map(other => other.name).join(' vs ');
      await chrome.notifications.create('clgr-live-' + row.game, {
        type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'),
        title: players + ' • Live on Chess.com', message: 'Click to watch this game.'
      });
      sent.add(row.game);
      await store.set({ watchNotified: [...sent].slice(-80) });
    }
  }
  async function openNotification(id) {
    const match = /^clgr-live-(\d{5,18})$/.exec(id);
    if (!match) return;
    const url = 'https://www.chess.com/game/live/' + match[1];
    try {
      const tabs = await chrome.tabs.query({ url: 'https://*.chess.com/*' });
      const tab = tabs.find(t => !t.incognito &&
        /^\/(?:game\/live|live\/game)\/(\d+)\/?$/.exec(new URL(t.url).pathname)?.[1] === match[1]);
      if (tab) {
        await chrome.tabs.update(tab.id, { active: true });
        await chrome.windows.update(tab.windowId, { focused: true });
        return;
      }
    } catch { /* The matched tab may have closed during the lookup. */ }
    await chrome.tabs.create({ url });
  }
  function bindClicks() {
    const click = chrome.notifications?.onClicked;
    if (click && !click.hasListener(openNotification)) click.addListener(openNotification);
  }
  const report = error => console.warn('Favorite check failed', error.message);
  async function schedule() {
    const { watchFavorites, watchAlerts } = await getSettings();
    if (!watchAlerts || !names(watchFavorites).length ||
        !await chrome.permissions.contains({ permissions: ['notifications'] })) {
      await chrome.alarms.clear(alarm);
      return;
    }
    bindClicks();
    if (!await chrome.alarms.get(alarm)) await chrome.alarms.create(alarm, { periodInMinutes: 1 });
    await refresh();
  }
  const configure = () => { schedule().catch(report); };
  bindClicks();
  chrome.runtime.onInstalled.addListener(configure);
  chrome.runtime.onStartup.addListener(configure);
  chrome.permissions.onAdded.addListener(configure);
  chrome.permissions.onRemoved.addListener(({ permissions }) => {
    if (permissions?.includes('notifications')) store.set({ watchAlerts: false }).catch(report);
    configure();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.watchFavorites) {
      const active = names(changes.watchFavorites.newValue);
      store.get(['watchPresence']).then(({ watchPresence = [] }) => {
        if (watchPresence.some(row => !active.includes(row.name))) {
          return store.set({ watchPresence: watchPresence.filter(row => active.includes(row.name)) });
        }
      }).catch(report);
    }
    if (changes.watchAlerts || changes.watchFavorites) configure();
  });
  chrome.alarms.onAlarm.addListener(event => { if (event.name === alarm) configure(); });
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg?.type !== 'CHECK_FAVORITES' || sender.url?.split('#')[0] !== chrome.runtime.getURL('src/watch/watch.html')) return false;
    refresh(msg.manual === true).then(() => reply({ok:true}), () => reply({ok:false}));
    return true;
  });
})();
