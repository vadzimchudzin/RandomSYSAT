'use strict';
const $ = (id) => document.getElementById(id);
const icon = (name) =>
  '<svg class="icon" aria-hidden="true"><use href="/static/icons.svg#' + esc(name) + '"/></svg>';
const tg =
  '<svg viewBox="0 0 32 32" class="tg"><circle cx="16" cy="16" r="16" fill="#29a9eb"/><path fill="white" d="M6 15.6 24 8.5q1.2-.4.9 1.3L22 23q-.3 1.3-1.7.5L14 19q-.5-.4.3-1.2l6-5.7q.7-.9-.4-.3l-8.2 5.3q-.7.5-1.7.2l-4-1q-1-.2 0-.7"/></svg>';
const esc = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
document.querySelectorAll('[data-i]').forEach((el) => (el.outerHTML = icon(el.dataset.i)));
const pad = (n) => String(n).padStart(2, '0');
const initials = (m) =>
  esc(
    m.name
      .split(/\s+/)
      .slice(0, 2)
      .map((x) => Array.from(x)[0])
      .join(''),
  );
const portrait = (m) =>
  m.photo ? '<img alt="' + initials(m) + '" src="' + esc(m.photo) + '">' : '<span class="initial">' + initials(m) + '</span>';
const avatar = (m) => '<span class="avatar">' + (m.photo ? portrait(m) : initials(m)) + '</span>';
const check = (b) => (b ? 'checked' : '');
const action = (key, text, css = 'primary') =>
  '<button class="' + css + '" data-do="' + key + '">' + text + '</button>';
const toggle = (id, label, b, disabled = false) =>
  '<label class="switch">' +
  label +
  '<input type="checkbox" id="' +
  id +
  '" ' +
  check(b) +
  ' ' +
  (disabled ? 'disabled' : '') +
  '></label>';
const colors = ['#a562ff', '#4197ff', '#db52d5', '#8682ff', '#448eff', '#af5fff', '#f06095'];
let s,
  group,
  members,
  demo,
  busy = false,
  spinning = false,
  muted = localStorage.muted === 'yes';
let finalStrip,
  positions = [],
  pos = 0,
  tick,
  ctx,
  selected,
  filtered,
  editing,
  poll,
  toastTimer;
const last = () => s.history[0];
const eligible = () => {
  const excluded = new Set(
    s.exclude ? s.history.filter((h) => h.series === s.series).map((h) => h.winner.id) : [],
  );
  return s.selected.filter((id) => !excluded.has(id)).map((id) => members.get(id));
};
document.addEventListener(
  'error',
  (e) => {
    if (e.target.tagName !== 'IMG') return;
    const fallback = document.createElement('span');
    fallback.className = 'initial';
    fallback.textContent = e.target.alt || '—';
    e.target.replaceWith(fallback);
  },
  true,
);

function toast(msg) {
  const t = $('toast');
  ($('dialog').open ? $('dialog') : document.body).append(t);
  t.textContent = msg;
  t.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.style.display = 'none'), 4200);
}
async function change(name, data = {}, close = true) {
  s = await api(name, data);
  if (close) $('dialog').close();
  render();
}
const settings = (patch) =>
  change('settings', {
    selected: s.selected,
    rounds: s.rounds,
    pictures: s.pictures,
    details: s.details,
    exclude: s.exclude,
    notify: s.notify,
    seconds: s.seconds,
    template: s.template,
    ...patch,
  });
function modeSound() {
  $('sound').innerHTML = icon(muted ? 'volume-x' : 'volume-2');
  $('sound').title = muted ? 'Включить звук' : 'Выключить звук';
}
function prizeIcon(name) {
  if (/airpods|наушник/i.test(name)) return 'headphones';
  if (/premium|звезд/i.test(name)) return 'star';
  if (/сертификат/i.test(name)) return 'ticket';
  return 'gift';
}

function render() {
  $('preview').disabled = s.index + Number(s.revealed) >= s.rounds.length;
  $('preview').title = $('preview').disabled ? 'Все призы разыграны — начните новую серию' : 'Зациклить анонс на весь экран';
  modeSound();
  $('mode').textContent = demo ? 'Демо-режим' : shared ? 'Общий профиль' : 'Локально';
  $('mode').classList.toggle('live', !demo);
  $('telegram').innerHTML = tg + (demo ? 'Подключить Telegram' : group.channel ? 'Канал подключён' : 'Группа подключена');
  $('telegram').title = 'Telegram';
  const pool = eligible(),
    win = s.revealed,
    h = last();
  $('stage').classList.toggle('won', win);
  $('round').innerHTML = win
    ? icon('trophy') + ' Победитель · Раунд ' + pad(s.index + 1)
    : 'Раунд ' + pad(s.index + 1) + ' / ' + pad(s.rounds.length);
  const title = win ? h.winner.name : s.rounds[s.index];
  $('prize').textContent = title;
  if (!win && s.pictures[s.index]) {
    const img = new Image();
    img.alt = '';
    img.src = s.pictures[s.index];
    $('prize').prepend(img);
  }
  $('prize').classList.toggle('long', title.length > 28);
  const preview = win ? [...pool.filter((m) => m.id !== h.winner.id), h.winner] : pool;
  positions = preview.length
    ? Array.from(
        { length: 17 },
        (_, i) => preview[(i + preview.length * 10 - (win ? 9 : 5)) % preview.length],
      )
    : [];
  if (win && finalStrip?.id === h.id) positions = finalStrip.cards;
  pos = 8;
  strip(win);
  const isLast = s.index + 1 === s.rounds.length;
  $('controls').innerHTML = win
    ? action(isLast ? 'reset' : 'next', (isLast ? 'Новая серия' : 'Следующий раунд') + icon('arrow-right'))
    : '<button class="primary" id="go" data-do="draw" ' +
      (pool.length ? '' : 'disabled') +
      '>' +
      icon('play') +
      'Запустить розыгрыш</button>' +
      '<label id="speed">' +
      icon('timer') +
      s.seconds +
      ' сек' +
      icon('chevron-down') +
      '<select aria-label="Длительность">' +
      [4, 8, 12, 20]
        .map(
          (n) =>
            '<option ' + (n === s.seconds ? 'selected' : '') + ' value="' + n + '">' + n + ' сек</option>',
        )
        .join('') +
      '</select></label>';
  caption();
  $('count').textContent = s.selected.length + ' / ' + group.members.length;
  const limit = innerWidth <= 570 ? 7 : innerWidth <= 1050 ? 8 : 10;
  $('people').innerHTML =
    '<button class="group" data-do="telegram">' +
    tg +
    '<div style="min-width:0"><span class="truncate">' +
    esc(group.name) +
    '</span><small>' +
    (demo ? 'Демонстрационная группа' : group.channel ? 'Канал Telegram' : 'Группа Telegram') +
    '</small></div>' +
    icon('chevron-right') +
    '</button>' +
    '<button class="stack" data-do="people" title="Выбор участников">' +
    s.selected
      .slice(0, limit)
      .map((id) => avatar(members.get(id)))
      .join('') +
    (s.selected.length > limit
      ? '<span class="more">+' + (s.selected.length - limit) + '</span>'
      : s.selected.length
        ? ''
        : 'Выберите участников') +
    '</button>' +
    toggle('exclude', 'Исключать победителей из следующих раундов', s.exclude);
  $('rounds').innerHTML = s.rounds
    .map((name, i) => {
      const current = i === s.index && !win,
        done = i < s.index || (i === s.index && win);
      const glyph = s.details[i].icon || prizeIcon(name);
      return (
        '<button class="row ' +
        (current ? 'current' : done ? 'played' : '') +
        '" data-do="edit" data-idx="' +
        i +
        '" ' +
        (done ? 'title="Разыгран · создать копию"' : '') +
        '><span class="num">' +
        pad(i + 1) +
        '</span><span class="badge b' +
        (i % 3) +
        '">' +
        (s.pictures[i] ? '<img alt="" src="' + esc(s.pictures[i]) + '">' : icon(glyph)) +
        '</span><span class="truncate">' +
        esc(name) +
        (s.details[i].description ? '<small class="truncate">' + esc(s.details[i].description) + '</small>' : '') +
        '</span>' +
        (current ? '<span class="tag">Сейчас</span>' : '') +
        icon(done ? 'circle-check' : 'pencil') +
        '</button>'
      );
    })
    .join('');
  const current = $('rounds').querySelector('.current');
  if (current) $('rounds').scrollTop = current.offsetTop - $('rounds').firstChild.offsetTop;
  scheduleCheck();
}
const statusText = {
  pending: 'Ожидает отправки',
  sending: 'Отправляем…',
  sent: 'Отправлено в Telegram',
  failed: 'Не отправлено',
  unknown: 'Проверьте отправку',
  off: 'Без отправки',
};
function caption() {
  if (s.revealed) {
    $('caption').innerHTML =
      icon('gift') +
      '<b>' +
      esc(last().prize) +
      '</b> · ' +
      (demo ? 'Демо-режим' : statusText[last().status]);
  } else {
    const n = eligible().length;
    const word =
      n % 100 >= 11 && n % 100 <= 14
        ? 'участников'
        : n % 10 === 1
          ? 'участник'
          : [2, 3, 4].includes(n % 10)
            ? 'участника'
            : 'участников';
    $('caption').innerHTML =
      icon('users') +
      n +
      ' ' +
      word +
      ' <span>·</span> ' +
      (s.notify ? 'Автоотправка в Telegram' : '1 победитель');
  }
}
function editingProfile() {
  return $('dialog').open && !$('historyItems') &&
    (!$('tgPanel') || $('tgPanel').hidden || unsavedPreferences());
}
function scheduleCheck() {
  clearTimeout(poll);
  const waiting = s.history.some(h => ['pending', 'sending'].includes(h.status));
  if (demo || (!shared && !waiting)) return;
  poll = setTimeout(async () => {
    try {
      if (busy || spinning || (!waiting && document.hidden)) return;
      if (!waiting && editingProfile()) return;
      await api(waiting ? 'delivery' : 'refresh');
      if (!spinning) caption();
      if ($('dialog').open && $('historyItems')) historyItems();
    } catch (e) {
      toast(e.message);
    } finally {
      scheduleCheck();
    }
  }, waiting ? 1600 : 5000);
}

function strip(win = false) {
  $('marker').hidden = !positions.length;
  $('empty').hidden = !!positions.length;
  $('strip').innerHTML = positions
    .map(
      (m, i) =>
        '<article class="card ' +
        (win && i === 8 ? 'chosen' : '') +
        '" style="--c:' +
        colors[(i + 3) % colors.length] +
        '">' +
        portrait(m) +
        '<div class="meta"><b>' +
        esc(m.name) +
        '</b><small>' +
        esc(m.handle ? '@' + m.handle : 'ID ' + m.id) +
        '</small></div></article>',
    )
    .join('');
  measure();
}
let width = 0,
  pitch = 0;
function measure() {
  const [a, b] = $('strip').children;
  if (!b) return;
  width = a.getBoundingClientRect().width;
  pitch = width + parseFloat(getComputedStyle($('strip')).columnGap);
  move();
}
function move() {
  $('strip').style.transform = 'translate3d(' + (-pos * pitch - width / 2) + 'px,0,0)';
}
function tone(freq, duration = 0.06, gain = 0.035) {
  if (muted || !ctx) return;
  const osc = ctx.createOscillator(),
    vol = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  vol.gain.value = gain;
  vol.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
  osc.connect(vol).connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + duration);
}
async function spin() {
  const pool = eligible();
  if (!pool.length || s.revealed) return;
  try {
    if (window.AudioContext && !muted) {
      ctx ??= new AudioContext();
      ctx.resume();
    }
  } catch {}
  const n = s.seconds * 5 + 12;
  const result = await api('draw', {});
  spinning = true;
  try {
    const winner = result.history[0].winner;
    // Only decorative cards use Math.random. The stored winner is immutable.
    const tail = Array.from({ length: n }, () => pool[Math.floor(Math.random() * pool.length)]);
    positions = positions.concat(tail);
    const end = positions.length - 9;
    positions[end] = winner;
    if (pool.length > 1) {
      const others = pool.filter((m) => m.id !== winner.id);
      for (const i of [end - 1, end + 1]) positions[i] = others[i % others.length];
    }
    finalStrip = { id: result.history[0].id, cards: positions.slice(end - 8, end + 9) };
    strip();
    $('controls').innerHTML =
      '<button class="primary" disabled>' + icon('shuffle') + 'Выбираем победителя…</button>';
    let start = performance.now();
    tick = 8;
    await new Promise((resolve) => {
      function frame(now) {
        const t = Math.max(0, Math.min(1, (now - start) / (1000 * s.seconds)));
        pos = 8 + (end - 8) * (1 - Math.pow(1 - t, 3.5));
        move();
        if (Math.round(pos) !== tick) {
          tick = Math.round(pos);
          tone(930 + t * 410);
        }
        if (t < 1) requestAnimationFrame(frame);
        else resolve();
      }
      requestAnimationFrame(frame);
    });
    [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.54, 0.06), i * 95));
    confetti();
  } finally {
    spinning = false;
    s = result;
    render();
  }
}

function canvas(id) {
  const el = $(id),
    dpr = Math.min(devicePixelRatio, 2),
    w = el.clientWidth,
    h = el.clientHeight;
  el.width = w * dpr;
  el.height = h * dpr;
  const c = el.getContext('2d');
  c.scale(dpr, dpr);
  return { w, h, c };
}
function waves() {
  const { w, h, c } = canvas('waves');
  let seed = 943;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  c.globalCompositeOperation = 'lighter';
  for (let side = 0; side < 2; side++) {
    c.save();
    if (side) {
      c.translate(w, 0);
      c.scale(-1, 1);
    }
    const g = c.createRadialGradient(w * 0.13, h * 0.36, 0, w * 0.13, h * 0.36, w * 0.28);
    g.addColorStop(0, side ? '#6c28e858' : '#572dff48');
    g.addColorStop(1, '#4529ff00');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 62; i++) {
      const a = i / 61;
      c.beginPath();
      c.moveTo(-0.02 * w, (0.045 + 0.4 * a) * h);
      c.bezierCurveTo(0.155 * w, (0.49 - 0.64 * a) * h, 0.24 * w, (-0.18 + 0.8 * a) * h, 0.44 * w, 0.52 * h);
      c.strokeStyle =
        'rgba(' +
        (side ? '159,80,255' : '105,91,255') +
        ',' +
        (0.065 + 0.15 * Math.pow(Math.cos(a * 5), 6)) +
        ')';
      c.lineWidth = 0.8;
      c.stroke();
    }
    c.restore();
  }
  for (let i = 0; i < w * 0.32; i++) {
    let x = rnd() * w,
      y = rnd() * h,
      a = rnd();
    c.fillStyle = 'rgba(187,155,255,' + a * 0.55 + ')';
    c.beginPath();
    c.arc(x, y, rnd() * 1.55, 0, Math.PI * 2);
    c.fill();
  }
}
function confetti() {
  const { w, h, c } = canvas('confetti'),
    now = performance.now();
  const bits = Array.from({ length: 155 }, (_, i) => ({
    x: w * (i % 2 ? 0.15 : 0.85),
    vx: (i % 2 ? 1 : -1) * (Math.random() * 0.58 - 0.12) * w,
    vy: (0.65 + Math.random() * 1.26) * h,
    a: Math.random() * 6,
  }));
  function frame(t) {
    const dt = (t - now) / 1000;
    c.clearRect(0, 0, w, h);
    bits.forEach(({ x, vx, vy, a }, i) => {
      c.save();
      c.translate(x + vx * dt, h * 0.92 - vy * dt + h * 0.83 * dt * dt);
      c.rotate(a + dt * 6);
      c.fillStyle = ['#c2ff54', '#af7cff', '#ffbd5e', '#fff', '#638aff'][i % 5];
      c.fillRect(-3, -3, 5 + 3 * Math.sin(dt * 8 + a), 11);
      c.restore();
    });
    if (dt < 2.7) requestAnimationFrame(frame);
    else c.clearRect(0, 0, w, h);
  }
  requestAnimationFrame(frame);
}
new ResizeObserver(() => {
  measure();
  waves();
}).observe($('stage'));

function modal(title, html) {
  $('modalTitle').textContent = title;
  $('content').innerHTML = html;
  if (!$('dialog').open) $('dialog').showModal();
  $('dialog').scrollTop = 0;
}
function people() {
  selected = new Set(s.selected);
  modal(
    'Участники',
    '<input type="search" id="search" placeholder="Поиск по имени, @нику или ID" aria-label="Поиск"><div class="flex"><div class="links">' +
      action('all', 'Выбрать всех', '') +
      action('none', 'Снять выбор', '') +
      '</div><span class="note" id="total"></span></div><div id="list"></div>' +
      action('apply', 'Сохранить выбор'),
  );
  $('search').oninput = filter;
  $('list').onscroll = rows;
  filter();
}
function filter() {
  const query = $('search').value.trim().toLowerCase();
  filtered = group.members.filter((m) =>
    (m.name + ' @' + m.handle + ' ' + m.id).toLowerCase().includes(query),
  );
  $('list').scrollTop = 0;
  rows();
}
function total() {
  $('total').textContent = 'Выбрано: ' + selected.size;
}
function rows() {
  const list = $('list'),
    first = Math.max(0, Math.floor(list.scrollTop / 56) - 3);
  total();
  list.innerHTML = filtered.length
    ? '<div style="height:' +
      filtered.length * 56 +
      'px"></div>' +
      filtered
        .slice(first, first + Math.ceil(list.clientHeight / 56) + 7)
        .map(
          (m, i) =>
            '<label class="row" style="top:' +
            (first + i) * 56 +
            'px">' +
            avatar(m) +
            '<span class="truncate">' +
            esc(m.name) +
            '<small>' +
            esc(m.handle ? '@' + m.handle : 'ID ' + m.id) +
            '</small></span><input type="checkbox" data-id="' +
            esc(m.id) +
            '" ' +
            check(selected.has(m.id)) +
            '></label>',
        )
        .join('')
    : '<p>Никого не нашли</p>';
}
function historyItems() {
  $('historyItems').innerHTML =
    s.history
      .map(
        (h, i) =>
          '<div class="entry"><div class="row">' +
          avatar(h.winner) +
          '<div class="truncate">' +
          esc(h.winner.name) +
          '<small>Серия ' +
          h.series +
          ' · Раунд ' +
          h.number +
          ' · Шанс 1 из ' +
          h.count +
          '</small></div></div><b>' +
          esc(h.prize) +
          '</b>' + (h.description ? '<p>' + esc(h.description) + '</p>' : '') + '<div class="note">' +
          new Date(h.created * 1000).toLocaleString('ru-RU') +
          ' · ' +
          statusText[h.status] +
          '</div>' +
          (h.status !== 'off' ? '<p class="note">' + esc(h.body) + '</p>' : '') +
          (h.error ? '<p class="note">' + esc(h.error) + '</p>' : '') +
          (!demo && group.canPost !== false && ['unknown', 'failed', 'off'].includes(h.status)
            ? action('retry:' + i, h.status === 'off' ? 'Отправить в Telegram' : 'Повторить отправку', 'secondary small')
            : '') +
          '</div>',
      )
      .join('') || '<p>Здесь появятся результаты сыгранных раундов.</p>';
}
let draftPicture;
function previewPhoto() {
  $('photoSample').innerHTML = draftPicture ? '<img alt="" src="' + esc(draftPicture) + '">' :
    icon(document.querySelector('[name=glyph]:checked').value || prizeIcon($('name').value));
  $('clearPhoto').hidden = !draftPicture;
}
async function choosePhoto(file) {
  if (!file) return;
  // Canvas would flatten an animated GIF to its first frame.
  if (file.type === 'image/gif') {
    if (file.size > 2 * 1024 * 1024) return toast('Выберите GIF до 2 МБ.');
    const reader = new FileReader();
    const source = await new Promise(resolve => {
      reader.onloadend = () => resolve(reader.result);
      reader.readAsDataURL(file);
    });
    if (!/^data:image\/gif;base64,R0lGOD[dl]h/.test(source)) return toast('Не удалось прочитать GIF.');
    const image = new Image();
    image.src = source;
    try {
      await image.decode();
    } catch {
      return toast('Не удалось прочитать GIF.');
    }
    draftPicture = source;
    return previewPhoto();
  }
  if (file.size > 20 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    return toast('Выберите JPG, PNG или WebP до 20 МБ · GIF до 2 МБ.');
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return toast('Не удалось прочитать изображение.');
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#111529';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  draftPicture = canvas.toDataURL('image/jpeg', 0.88);
  if (draftPicture.length > 3200000) draftPicture = canvas.toDataURL('image/jpeg', 0.72);
  previewPhoto();
}
const prizeIcons = {
  '': 'Авто', gift: 'Подарок', headphones: 'Наушники', star: 'Звезда', ticket: 'Билет',
  crown: 'Корона', monitor: 'Монитор', package: 'Коробка', sparkles: 'Искры',
};
function prizes(i, copy = false) {
  const first = s.index + Number(s.revealed);
  const add = copy || i === s.rounds.length;
  if (add && s.rounds.length >= 100) return toast('Максимум 100 раундов');
  editing = add ? null : i;
  draftPicture = s.pictures[i] || '';
  const detail = s.details[i] || { description: '', icon: '' };
  const place = copy ? Math.max(first, i + 1) : i;
  const count = s.rounds.length - Number(!add);
  modal(
    copy ? 'Копия приза' : add ? 'Новый приз' : 'Приз · Раунд ' + pad(i + 1),
    '<label class="field">Название приза<input type="text" id="name" maxlength="100" placeholder="Например, беспроводные наушники" value="' +
      esc(s.rounds[i] || '') + '"></label>' +
    '<label class="field">Описание для ТВ-анонса<input type="text" id="description" maxlength="120" placeholder="Модель, цвет или условия получения" value="' +
      esc(detail.description) + '"></label>' +
    '<div class="photoField"><div id="photoSample"></div><div><label class="secondary small">Выбрать фото или GIF' +
      '<input type="file" id="photoFile" accept="image/jpeg,image/png,image/webp,image/gif" hidden></label>' +
      '<button id="clearPhoto" type="button">Убрать фото</button><small>JPG, PNG или WebP до 20 МБ · GIF до 2 МБ</small></div></div>' +
    '<div class="field">Значок без фото<div class="glyphPicker">' +
      Object.entries(prizeIcons).map(([value, label]) =>
        '<label title="' + label + '"><input type="radio" name="glyph" aria-label="' + label + '" value="' + value + '" ' +
        check(value === detail.icon) + '>' + (value ? icon(value) : label) + '</label>').join('') +
    '</div></div>' +
    '<div class="pair"><label class="field">Позиция<select id="place">' +
      Array.from({length: count - first + 1}, (_, k) => first + k).map(k =>
        '<option value="' + k + '" ' + (k === place ? 'selected' : '') + '>Раунд ' + pad(k + 1) + '</option>').join('') +
    '</select></label><label class="field">Количество<input id="copies" type="number" min="1" max="' +
      (100 - count) + '" value="1"></label></div>' +
    '<div class="note">Каждый экземпляр — отдельный раунд с одним победителем.</div>' +
    (!add ? '<div class="flex">' +
      (s.rounds.length < 100 ? action('duplicate', icon('copy') + 'Создать копию', 'secondary small') : '') +
      (s.rounds.length > s.index + 1 ? action('remove', icon('trash-2') + 'Удалить', 'danger') : '') + '</div>' : '') +
    action('savePrize', add ? 'Добавить' : 'Сохранить'),
  );
  previewPhoto();
  $('name').oninput = previewPhoto;
  document.querySelectorAll('[name=glyph]').forEach(el => el.onchange = previewPhoto);
  $('photoFile').onchange = (e) => run(() => choosePhoto(e.target.files[0]));
  $('clearPhoto').onclick = () => {
    draftPicture = '';
    $('photoFile').value = '';
    previewPhoto();
  };
  $('name').focus();
}
function commitPrize(remove = false) {
  const list = s.rounds.map((name, i) => ({ name, picture: s.pictures[i], detail: s.details[i] }));
  if (editing !== null) list.splice(editing, 1);
  if (remove) {
    if (!confirm('Удалить этот приз и его раунд?')) return;
  } else {
    const name = $('name').value.trim();
    if (!name) return toast('Укажите название приза');
    if (!$('copies').value || !$('copies').reportValidity()) return toast('Укажите количество от 1 до ' + $('copies').max);
    const detail = {
      description: $('description').value.trim(),
      icon: document.querySelector('[name=glyph]:checked').value,
    };
    const picture = draftPicture.startsWith('data:') ? '@upload' : draftPicture;
    list.splice(Number($('place').value), 0, ...Array(Number($('copies').value)).fill({name, detail, picture}));
  }
  return settings({
    rounds: list.map(p => p.name), pictures: list.map(p => p.picture), details: list.map(p => p.detail),
    upload: !remove && draftPicture.startsWith('data:') ? draftPicture : undefined,
  });
}

function preferences(section = 'app') {
  const tabs = { app: 'Розыгрыш и ТВ', tg: 'Telegram', message: 'Сообщение' };
  modal('Настройки',
    '<div class="settingsTabs">' + Object.entries(tabs).map(([key, label]) =>
      action('panel:' + key, label, 'tab')).join('') + '</div>' +
    '<div class="settingsPanel" id="appPanel">' +
      '<label class="flex speedLabel">Время прокрутки<select id="duration">' +
        [4, 8, 12, 20].map(n => '<option value="' + n + '" ' + (n === s.seconds ? 'selected' : '') + '>' +
          n + ' сек</option>').join('') + '</select></label>' +
      toggle('audioOn', 'Звук розыгрыша', !muted) +
      toggle('noRepeat', 'Исключать победителей из следующих раундов', s.exclude) +
      '<div class="sectionTitle">' + icon('monitor') + 'Оформление и ТВ-анонс</div>' +
      toggle('winter', 'Новогодний режим · гирлянды и снег', localStorage.winter === 'yes') +
      toggle('tvFaces', 'Показывать участников на ТВ', showFaces()) +
      '<p class="note">Включайте показ имён и фото с согласия участников. Если выключить, в рулетке будут только призы. ТВ-анонс не выбирает победителя.</p></div>' +
    '<div class="settingsPanel" id="tgPanel">' + connectionFields() + '</div>' +
    '<div class="settingsPanel" id="messagePanel">' +
      toggle('notify', 'Публиковать результат в Telegram', s.notify, demo || group.canPost === false) +
      (demo ? '<p>В деморежиме сообщения не отправляются. Подключите группу или канал на вкладке «Telegram».</p>'
        : '<p>Отправитель — ' + (group.bot ? '@' + esc(group.bot) : 'подключённый аккаунт') +
          '. Получатель: <strong>' + esc(group.name) + '</strong>. До отправки оставьте приложение запущенным.</p>') +
      '<p class="note">Если у приза есть фото или GIF, бот отправит файл с текстом в подписи (до 1024 символов). Без фото отправит только текст.</p>' +
      '<label class="field">Текст сообщения<textarea id="template" maxlength="1000">' +
        esc(s.template) + '</textarea></label>' +
      '<div class="note">{winner} — имя и ник · {prize} — приз · {round} — раунд · {description} — описание приза</div></div>' +
    action('saveSettings', 'Сохранить настройки'),
  );
  selectPanel(section);
}
function selectPanel(section) {
  document.querySelectorAll('.settingsTabs button').forEach(button => {
    const key = button.dataset.do.split(':')[1];
    button.setAttribute('aria-pressed', String(key === section));
    $(key + 'Panel').hidden = key !== section;
  });
  document.querySelector('[data-do=saveSettings]').hidden = section === 'tg';
  $('dialog').scrollTop = 0;
}
function unsavedPreferences() {
  return $('winter').checked !== (localStorage.winter === 'yes') || $('tvFaces').checked !== showFaces() ||
    $('template').value !== s.template || $('notify').checked !== s.notify || $('audioOn').checked === muted ||
    $('noRepeat').checked !== s.exclude || Number($('duration').value) !== s.seconds;
}
function connectionFields() {
  if (!group.bot) return '<p>Для подключения настройте SYSAT_PASSWORD, BOT_TOKEN и BOT_CHAT в Vercel. Для списка участников добавьте API_ID и API_HASH. Для каналов они обязательны. Без них доступны только события группы за последние сутки.</p>' +
    '<label class="field">Пароль ведущего<input type="password" autocomplete="off" id="operator"></label>' +
    action('bot', 'Подключить Telegram');
  const info = shared ? '<p>Общий профиль · изменения сохраняются на сервере.</p>' :
    '<p>Только этот браузер. Для общего профиля настройте REDIS_URL в Vercel.</p>';
  if (group.channel) return info + '<p>Канал: ' + esc(group.name) + ' · Загружено подписчиков: ' + group.members.length + '</p>' +
    '<p class="note">Telegram может вернуть неполный список. В розыгрыше участвуют только выбранные из загруженных подписчиков.</p>' +
    (group.canPost ? '' : '<p>Для публикации дайте боту право отправлять сообщения в канал и обновите список.</p>') +
    action('sync', 'Обновить подписчиков') + action('disconnect', 'Отключить бота', 'secondary');
  return info + '<p>' + esc(group.name) + ' · ' + group.members.length + ' участников · ' +
    (group.mode === 'roster' ? 'Список группы' : 'По событиям') + '</p>' +
    (group.more ? '<p>Есть ещё события. Обновите список повторно.</p>' : '') +
    action('sync', 'Обновить участников') + action('disconnect', 'Отключить бота', 'secondary');
}
async function fullscreen() {
  if (document.fullscreenElement) await document.exitFullscreen();
  else if ($('stage').classList.contains('theater')) $('stage').classList.remove('theater');
  else
    try {
      await $('stage').requestFullscreen();
    } catch {
      $('stage').classList.add('theater');
    }
  fullIcon();
}
function fullIcon() {
  $('full').innerHTML = icon(
    document.fullscreenElement || $('stage').classList.contains('theater') ? 'minimize' : 'maximize',
  );
  measure();
}
document.addEventListener('fullscreenchange', fullIcon);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('stage').classList.contains('theater')) fullscreen();
  if (e.key === 'Enter' && e.target.id === 'name') $('content').querySelector('[data-do=savePrize]').click();
});
async function handle(key, el) {
  const [name, arg] = key.split(':');
  switch (name) {
    case 'preview': {
      if (arg) {
        $('dialog').close();
        if (arg === 'faces') localStorage['tvFaces-' + group.id] = 'yes';
        return startPreview(arg === 'faces');
      }
      const count = eligible().length;
      if (!count) return modal('Нет участников для ТВ-анонса',
        '<p>Проверьте выбор участников и исключение победителей прошлых раундов.</p>' +
        action('people', 'Выбрать участников') + action('preview:prizes', 'Только призы', 'secondary'));
      if (!demo && !showFaces()) return modal('Что показать в ТВ-анонсе?',
        '<p><strong>' + esc(group.name) + '</strong> · Участников: ' + count + '</p>' +
        '<p>В рулетке появятся имена и доступные фото. Включайте показ с согласия участников.</p>' +
        '<p class="note">Выбор можно изменить в настройках Telegram-группы или канала → «Розыгрыш и ТВ».</p>' +
        action('preview:faces', 'Показать участников') + action('preview:prizes', 'Только призы', 'secondary'));
      return startPreview(showFaces());
    }
    case 'home':
      return window.scrollTo({ top: 0, behavior: 'smooth' });
    case 'draw':
      return spin();
    case 'next':
      return change('next');
    case 'reset':
      return modal(
        'Начать новую серию?',
        '<p>Розыгрыш начнётся с первого раунда. Все выбранные участники снова смогут выиграть. Призы, настройки и история сохранятся.</p>' +
          action('confirmReset', 'Начать заново') +
          action('close', 'Отмена', 'secondary'),
      );
    case 'confirmReset':
      return change('reset');
    case 'telegram':
      return preferences('tg');
    case 'panel':
      return selectPanel(arg);
    case 'settings':
      return preferences();
    case 'bot':
    case 'sync':
    case 'disconnect': {
      if (unsavedPreferences() && !confirm('Изменения настроек не сохранены. Продолжить без сохранения?')) return;
      const data = {};
      if (name === 'bot') data.password = $('operator').value;
      const label = el.textContent;
      el.disabled = true;
      el.textContent = (data.mode === 'roster' || (name === 'sync' && group.mode === 'roster'))
        ? 'Загружаю участников и фото…' : 'Подождите…';
      try {
        loadState(await api(name, data));
        if ($('dialog').open) preferences('tg');
        if (!group.bot) toast('Бот отключён');
        else if (!shared) toast('Только этот браузер: для общего профиля нужен REDIS_URL.');
        else if (group.canPost === false) toast('Дайте боту право публикации и обновите список.');
        else if (!s.notify) toast('Откройте «Сообщение», включите публикацию и сохраните настройки.');
      } finally {
        el.textContent = label;
        el.disabled = false;
      }
      return;
    }
    case 'saveSettings': {
      const winter = $('winter').checked, faces = $('tvFaces').checked;
      if (!$('template').value.includes('{winner}')) {
        selectPanel('message');
        return toast('Вставьте {winner} в текст сообщения.');
      }
      const silent = !$('audioOn').checked;
      await settings({ template: $('template').value, notify: $('notify').checked,
        seconds: Number($('duration').value), exclude: $('noRepeat').checked });
      muted = silent;
      localStorage.muted = muted ? 'yes' : 'no';
      modeSound();
      localStorage.winter = winter ? 'yes' : 'no';
      localStorage['tvFaces-' + group.id] = faces ? 'yes' : 'no';
      decorate();
      return;
    }
    case 'history':
      modal('История розыгрышей', '<div id="historyItems" style="display:grid;gap:1rem"></div>');
      return historyItems();
    case 'retry':
      if (confirm('Проверьте чат: первое сообщение могло дойти. Отправить результат ещё раз?')) {
        await change('retry', { id: s.history[Number(arg)].id }, false);
        historyItems();
      }
      return;
    case 'fair':
      return modal(
        'Как выбирается победитель?',
        '<p>Сначала браузер формирует список уникальных ID и, если включено исключение, убирает победителей этой серии.</p><p>Затем браузер выбирает один ID с помощью Web Crypto. Шанс у каждого одинаковый: 1 из N.</p><p>Результат сохраняется до анимации. Длительность, порядок карточек и наличие фото не влияют на исход. История не заменяет независимый аудит.</p>' +
          action('close', 'Понятно'),
      );
    case 'people':
      return people();
    case 'all':
    case 'none':
      filtered.forEach((m) => (name === 'all' ? selected.add(m.id) : selected.delete(m.id)));
      return rows();
    case 'apply':
      return settings({ selected: group.members.map((m) => m.id).filter((id) => selected.has(id)) });
    case 'add':
      if (s.rounds.length === 100) return toast('Максимум 100 раундов');
      return prizes(s.rounds.length);
    case 'edit': {
      const i = Number(el.dataset.idx);
      return prizes(i, i < s.index + Number(s.revealed));
    }
    case 'duplicate': {
      const at = editing + 1;
      editing = null;
      $('modalTitle').textContent = 'Копия приза';
      $('place').add(new Option('Раунд ' + pad(s.rounds.length + 1), s.rounds.length));
      $('place').value = at;
      $('copies').max = 100 - s.rounds.length;
      el.parentElement.remove();
      document.querySelector('[data-do=savePrize]').textContent = 'Добавить копию';
      $('name').focus();
      return;
    }
    case 'remove':
      return commitPrize(true);
    case 'savePrize':
      return commitPrize();
    case 'close':
      return $('dialog').close();
  }
}
async function run(fn) {
  if (busy) return;
  busy = true;
  try {
    await fn();
  } catch (e) {
    toast(e.message);
    if (s) render();
  } finally {
    busy = false;
  }
}
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-do]');
  if (!el) return;
  const key = el.dataset.do;
  if (key === 'full') return fullscreen();
  if (key === 'sound') {
    muted = !muted;
    localStorage.muted = muted ? 'yes' : 'no';
    modeSound();
    return;
  }
  run(() => handle(key, el));
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (busy) {
    if (el.id === 'exclude') el.checked = s.exclude;
    return;
  }
  if (el.id === 'exclude') run(() => settings({ exclude: el.checked }));
  if (el.matches('#speed select')) run(() => settings({ seconds: Number(el.value) }));
  if (el.dataset.id) {
    if (el.checked) selected.add(el.dataset.id);
    else selected.delete(el.dataset.id);
    total();
  }
});
function loadState(data) {
  finalStrip = null;
  s = data.state;
  group = data.group;
  demo = group.id === 'demo';
  members = new Map(group.members.map((m) => [m.id, m]));
  render();
}
run(async () => loadState(await api('state')));
