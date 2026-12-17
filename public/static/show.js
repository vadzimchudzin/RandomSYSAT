'use strict';

const tv = $('tv');
const track = $('tvTrack');
const showFaces = () => (localStorage['tvFaces-' + group.id] ?? (demo ? 'yes' : 'no')) === 'yes';
$('tvLogo').append(document.querySelector('.brand').cloneNode(true));

function decorate() {
  const winter = localStorage.winter === 'yes';
  document.body.classList.toggle('winter', winter);
  document.querySelectorAll('.holiday').forEach(node => node.remove());
  if (!winter) return;
  const layer = document.createElement('div');
  layer.className = 'holiday';
  layer.ariaHidden = 'true';
  const bulbs = ['#ffd166', '#ff4263', '#50dfff', '#ffdb85', '#6ff8bc'];
  for (let i = 0; i < 6; i++) {
    const row = document.createElement('div');
    row.className = 'wire';
    for (let j = 0; j < 10; j++) {
      const x = (j + .5) / 10;
      const bulb = document.createElement('i');
      bulb.style.cssText = 'left:' + x * 100 + '%;top:' + (4 * x * (1 - x) * 100) +
        '%;--bulb:' + bulbs[(j + i) % 5] + ';animation-delay:-' + (i + j * .35) + 's';
      row.append(bulb);
    }
    layer.append(row);
  }
  for (let i = 0; i < 76; i++) {
    const flake = document.createElement('span');
    flake.style.cssText = 'left:' + Math.random()*100 + '%;width:' + (.15 + Math.random()*.5) +
      'vmin;animation-duration:' + (6 + Math.random()*13) + 's;animation-delay:-' + Math.random()*20 + 's';
    layer.append(flake);
  }
  tv.append(layer);
  $('stage').append(layer.cloneNode(true));
}
decorate();

// A presentation only: no draw requests, changes to the roster or result messages.
const period = 7200;
let advancePreview, motion;
function art(index) {
  const url = s.pictures[index];
  return url ? '<img alt="" src="' + esc(url) + '">' : icon(s.details[index].icon || prizeIcon(s.rounds[index]));
}
function startPreview(faces) {
  const first = s.index + Number(s.revealed);
  const count = s.rounds.length - first;
  if (!count || !tv.hidden) return;
  const pool = faces ? eligible() : [];
  let round = 0, offset = 0;
  const at = n => first + n % count;
  const ticket = n => {
    const member = pool[n % pool.length], idx = at(n);
    const image = member ? portrait(member) : art(idx);
    const label = member ? member.name : s.rounds[idx];
    const handle = member?.handle?.trim().replace(/^@+/, '');
    const nick = handle ? '<small dir="ltr">@' + esc(handle) + '</small>' : '';
    return '<div class="ticket" style="--tone:' + colors[n % colors.length] + '">' +
      image + '<div class="ticketCaption"><strong>' + esc(label) + '</strong>' + nick + '</div></div>';
  };
  const showPrize = () => {
    const idx = at(round);
    const name = s.rounds[idx];
    $('tvRound').textContent = 'Раунд ' + pad(idx + 1) + ' / ' + pad(s.rounds.length);
    $('tvGlyph').innerHTML = art(idx);
    $('tvPrize').textContent = name;
    $('tvDescription').textContent = s.details[idx].description;
    $('tvPrize').className = name.length > 42 ? 'compact' : name.length > 18 ? 'medium' : '';
    const spot = tv.querySelector('.spotlight');
    spot.animate([{opacity: .1, transform: 'translateY(2vh) scale(.95)'}, {opacity: 1, transform: 'none'}],
      {duration: 550, easing: 'ease-out'});
    $('tvQueue').innerHTML = Array.from({length: Math.min(count, 3)}, (_, i) => {
      const k = at(round + i);
      return '<div>' + art(k) + '<span>' + esc(s.rounds[k]) + '</span></div>';
    }).join('');
    // Keep a fixed number of DOM nodes even for long rosters. The last frame
    // matches the start of the next lap; the centre never declares a winner.
    const step = 14;
    track.innerHTML = Array.from({length: step + 13}, (_, i) => ticket(i + offset)).join('');
    const position = n => 'translateX(calc(' + (-n) + ' * var(--step)))';
    motion?.cancel();
    motion = track.animate([
      {transform: position(0), easing: 'cubic-bezier(.36,.04,.55,1)'},
      {transform: position(step - 2), offset: .62, easing: 'linear'},
      {transform: position(step)},
    ], {duration: period, fill: 'forwards'});
    offset += step;
    round = (round + 1) % count;
    advancePreview = setTimeout(showPrize, period);
  };
  document.querySelector('header').inert = $('stage').closest('main').inert = true;
  tv.hidden = false;
  $('endPreview').focus({preventScroll: true});
  showPrize();
  tv.requestFullscreen?.().catch(() => {});
}

function stopPreview() {
  if (tv.hidden) return;
  clearTimeout(advancePreview);
  motion?.cancel();
  if (document.fullscreenElement === tv) document.exitFullscreen().catch(() => {});
  tv.hidden = true;
  track.replaceChildren();
  document.querySelector('header').inert = $('stage').closest('main').inert = false;
  $('preview').focus({preventScroll: true});
}
$('endPreview').onclick = stopPreview;
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) stopPreview();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !tv.hidden) stopPreview();
});
