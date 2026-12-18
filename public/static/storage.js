'use strict';
// Shared profiles use server revisions; demo and standalone mode use IndexedDB. Telegram credentials never enter persistent browser storage.
let operatorPassword = '';
let shared = false;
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

async function telegram(action, payload = {}) {
  const auth = Array.from(new TextEncoder().encode(operatorPassword),
    n => n.toString(16).padStart(2, '0')).join('');
  const response = await fetch('/api/telegram', {
    method: 'POST', keepalive: !!payload.waitFor,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + auth },
    body: JSON.stringify({ action, ...payload }),
  });
  if (response.status === 413) throw new Error('Профиль слишком большой. Уменьшите фото призов.');
  const result = await response.json().catch(() => { throw new Error('Сервер не ответил. Проверьте соединение.'); });
  if (response.status === 409 && shared) {
    const current = await telegram('profile');
    if (current.snapshot) {
      $('dialog').close();
      loadState(current.snapshot);
    }
  }
  if (!response.ok) throw new Error(result.error || 'Ошибка Telegram');
  return result;
}

async function persist(snapshot, revision) {
  if (shared) {
    const result = await telegram('save', { snapshot, revision });
    snapshot.state.revision = result.revision;
  } else {
    snapshot.state.revision++;
    await record(snapshot.group.id, snapshot);
  }
}

async function openDraw(next, previous) {
  const seed = await (await fetch('/demo.json')).json();
  next ??= seed.group;
  let saved = shared ? previous : await record(next.id);
  const revision = saved?.state.revision ?? 0;
  if (shared && !saved) {
    const local = await record(next.id);
    if (local && confirm('Перенести локальные настройки, призы и историю в общий профиль? Их увидят все ведущие.')) {
      saved = local;
      for (const item of saved.state.history) {
        if (['pending', 'sending'].includes(item.status)) item.status = 'unknown';
      }
    }
  }
  const state = saved?.state ?? seed.state;
  if (next.bot && (!saved || saved.group.canPost === false)) state.notify = next.canPost !== false;
  if (next.canPost === false) state.notify = false;
  const known = new Set(saved?.group.members.map(m => m.id));
  const selected = new Set(saved ? state.selected : []);
  state.selected = next.members.map(m => m.id).filter(id => !known.has(id) || selected.has(id));
  for (const item of state.history) {
    if (!shared && item.status === 'sending') item.status = 'unknown';
  }
  const result = { group: next, state };
  await persist(result, revision);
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
    if (action === 'bot') {
      operatorPassword = data.password;
      const profile = await telegram('profile');
      shared = profile.shared;
      if (profile.snapshot) return profile.snapshot;
      const previous = shared ? null : await record('lastBot');
      try {
        const next = await telegram('sync', { group: previous });
        if (!shared) await record('lastBot', next);
        return await openDraw(next);
      } catch (e) {
        shared = false;
        throw e;
      }
    }
    if (action === 'refresh' || (shared && action === 'delivery')) {
      if (!shared || demo) return;
      const revision = s.revision;
      const result = await telegram(action === 'delivery' ? 'deliver' : 'profile', { revision });
      if (!result.shared) throw new Error('Общее хранилище отключено.');
      if (result.snapshot && s.revision === revision) {
        if (editingProfile()) return;
        loadState(result.snapshot);
        if ($('dialog').open && $('tgPanel') && !$('tgPanel').hidden) preferences('tg');
        if ($('dialog').open && $('historyItems')) historyItems();
      }
      return;
    }
    const saved = shared ? structuredClone({ group, state: s }) : await record(group.id);
    const state = saved.state;
    if (state.revision !== s.revision) throw new Error('Список изменился в другой вкладке. Обновите страницу.');
    const pending = state.history.find(h => h.status === 'pending');
    if (['sync', 'disconnect'].includes(action)) {
      if (pending || state.history.some(h => h.status === 'sending')) throw new Error('Дождитесь отправки результата.');
      if (action === 'disconnect') {
        operatorPassword = '';
        shared = false;
        return openDraw();
      }
      const next = await telegram('sync', { group });
      if (next.id !== group.id) throw new Error('Адресат изменился. Подключитесь заново.');
      if (!shared) await record('lastBot', next);
      return openDraw(next, saved);
    }
    const now = Date.now() / 1000;
    if (action === 'delivery') {
      if (pending && pending.due <= now) {
        pending.status = 'sending';
        await record(group.id, saved);
        try {
          await telegram('send', { group: { id: group.id }, body: pending.body,
            picture: state.pictures[pending.pictureIndex] });
          pending.status = 'sent';
        } catch (e) {
          pending.error = e.message;
          pending.status = 'unknown';
        }
        await record(group.id, saved);
      }
      s.history = state.history;
      return;
    }
    if (action === 'settings') {
      const { upload, ...settings } = data;
      if (settings.rounds.length > 100) throw new Error('Максимум 100 раундов.');
      const previousPictures = state.pictures;
      Object.assign(state, settings);
      state.pictures = state.pictures.map(p => p === '@upload' ? upload : p);
      // Reference the original photo without duplicating large JPEGs in the shared snapshot.
      for (const item of state.history) {
        if (item.pictureIndex == null) continue;
        const index = state.pictures.indexOf(previousPictures[item.pictureIndex]);
        if (index >= 0) item.pictureIndex = index;
        else if (['pending', 'sending'].includes(item.status))
          throw new Error('Дождитесь отправки фото перед изменением приза.');
        else delete item.pictureIndex;
      }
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
      const pictureIndex = group.bot && state.pictures[state.index] ? state.index : undefined;
      if (state.notify && pictureIndex != null && [...body].length > 1024)
        throw new Error('Сократите подпись к фото до 1024 символов с учётом имени и приза.');
      state.history.unshift({ id: crypto.randomUUID(), winner, prize, description, body, pictureIndex,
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
      const item = state.history.find(h => h.id === data.id && ['failed','unknown','off'].includes(h.status));
      if (!item) throw new Error('Проверьте статус сообщения.');
      if (item.pictureIndex != null && [...item.body].length > 1024)
        throw new Error('Подпись длиннее 1024 символов. Отправьте результат вручную.');
      Object.assign(item, { status: 'pending', due: now, error: '' });
    } else throw new Error('Действие недоступно.');
    await persist(saved, s.revision);
    if (shared && ['draw', 'retry'].includes(action)) {
      const item = state.history.find(h => h.id === (data.id || state.history[0].id));
      if (item.status === 'pending') {
        // If this request is interrupted, scheduleCheck resumes from the saved queue.
        telegram('deliver', { waitFor: item.id }).catch(() => {});
      }
    }
    return state;
  });
}
