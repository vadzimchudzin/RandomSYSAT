'use strict';
// One operator per browser. Telegram credentials never enter persistent browser storage.
let operatorPassword = '';
const database = new Promise((resolve, reject) => {
  const req = indexedDB.open('sysat', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('draws');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
async function record(key, value) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('draws', value ? 'readwrite' : 'readonly');
    const store = tx.objectStore('draws');
    const req = value ? store.put(value, key) : store.get(key);
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error);
  });
}

async function telegram(action, previous, body) {
  const auth = Array.from(new TextEncoder().encode(operatorPassword),
    n => n.toString(16).padStart(2, '0')).join('');
  const response = await fetch('/api/telegram', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + auth },
    body: JSON.stringify({ action, group: previous, body }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Ошибка Telegram');
  return result;
}

async function openDraw(next) {
  const seed = await (await fetch('/demo.json')).json();
  next ??= seed.group;
  const saved = await record(next.id);
  const state = saved?.state ?? seed.state;
  if (next.canPost === false) state.notify = false;
  const known = new Set(saved?.group.members.map(m => m.id));
  const selected = new Set(saved ? state.selected : []);
  state.selected = next.members.map(m => m.id).filter(id => !known.has(id) || selected.has(id));
  for (const item of state.history) {
    if (item.status === 'sending') item.status = 'unknown';
  }
  const result = { group: next, state };
  state.revision++;
  await record(next.id, result);
  return result;
}

function pick(pool) {
  if (!pool.length) throw new Error('Выберите участников.');
  const limit = 2 ** 32 - (2 ** 32 % pool.length);
  let n;
  do { n = crypto.getRandomValues(new Uint32Array(1))[0]; } while (n >= limit);
  return pool[n % pool.length];
}

async function api(action, data = {}) {
  return navigator.locks.request('sysat-draw', async () => {
    if (action === 'state') return openDraw();
    const saved = await record(group.id);
    const state = saved.state;
    if (state.revision !== s.revision) throw new Error('Список изменился в другой вкладке. Обновите страницу.');
    const pending = state.history.find(h => h.status === 'pending');
    if (['bot', 'sync', 'disconnect'].includes(action)) {
      if (pending) throw new Error('Дождитесь отправки результата.');
      if (action === 'disconnect') {
        operatorPassword = '';
        return openDraw();
      }
      if (action === 'bot') operatorPassword = data.password;
      const previous = action === 'bot' ? (await record('lastBot')) : group;
      const next = await telegram('sync', previous);
      await record('lastBot', next);
      return openDraw(next);
    }
    const now = Date.now() / 1000;
    if (action === 'delivery') {
      if (pending && pending.due <= now) {
        pending.status = 'sending';
        await record(group.id, saved);
        try {
          await telegram('send', { id: group.id }, pending.body);
          pending.status = 'sent';
        } catch {
          pending.status = 'unknown';
        }
        await record(group.id, saved);
      }
      return Object.fromEntries(state.history.map(h => [h.id, h.status]));
    }
    if (action === 'settings') {
      const { upload, ...settings } = data;
      if (settings.rounds.length > 100) throw new Error('Максимум 100 раундов.');
      Object.assign(state, settings);
      state.pictures = state.pictures.map(p => p === '@upload' ? upload : p);
    } else if (action === 'draw') {
      if (state.revealed) throw new Error('Раунд уже сыгран.');
      const pool = eligible();
      const winner = pick(pool);
      const prize = state.rounds[state.index];
      const description = state.details[state.index].description;
      const values = { prize, description, round: state.index + 1,
        winner: winner.name + (winner.handle ? ' @' + winner.handle : '') };
      const body = state.template.replace(/{(winner|round|prize|description)}/g, (_, key) => values[key]);
      if (body.length > 4000) throw new Error('Сократите сообщение.');
      state.history.unshift({ id: crypto.randomUUID(), winner, prize, description, body,
        series: state.series, number: state.index + 1, count: pool.length, created: now,
        due: now + state.seconds + 1, status: state.notify && group.bot ? 'pending' : 'off' });
      state.revealed = true;
    } else if (action === 'next' && state.revealed && state.index + 1 < state.rounds.length) {
      state.index++;
      state.revealed = false;
    } else if (action === 'reset') {
      state.series++;
      state.index = 0;
      state.revealed = false;
    } else if (action === 'retry') {
      const item = state.history.find(h => h.id === data.id && ['failed','unknown'].includes(h.status));
      if (!item) throw new Error('Проверьте статус сообщения.');
      Object.assign(item, { status: 'pending', due: now });
    } else throw new Error('Действие недоступно.');
    state.revision++;
    await record(group.id, saved);
    return state;
  });
}
