// Visitor counts (GoatCounter): plays per episode, and clicks out to the podcast apps.
const tally = (path, title) => { try { window.goatcounter?.count?.({ path, title, event: true }); } catch {} };
document.addEventListener('click', ev => {
  const a = ev.target.closest('a[href^="http"], a[href^="mailto:"]'); if (!a || a.dataset.yt) return;
  const site = [['podcasts.apple.com', 'Apple Podcasts'], ['open.spotify.com', 'Spotify'], ['iheart.com', 'iHeart'], ['youtube.com', 'YouTube'], ['patreon.com', 'Patreon'], ['instagram.com', 'Instagram'], ['facebook.com', 'Facebook'], ['mailto:', 'Email']].find(([k]) => a.href.includes(k));
  if (site) tally('click-' + site[1].toLowerCase().replace(' ', '-'), 'Clicked: ' + site[1]);
}, true);
document.querySelectorAll('.player').forEach(p => p.querySelector('audio').addEventListener('play', () => tally('audio/' + p.dataset.ep, 'Audio play: ' + p.dataset.ep), { once: true }));
document.querySelectorAll('[data-gear]').forEach(a => a.addEventListener('click', () => tally('gear/' + a.dataset.gear.toLowerCase().replace(/[^a-z0-9]+/g, '-'), 'Gear link: ' + a.dataset.gear)));
// Audio player. Without JavaScript the browser's own controls stay in place.
const clock = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
document.querySelectorAll('.player').forEach(box => {
  const a = box.querySelector('audio'), total = () => (isFinite(a.duration) && a.duration) || +box.dataset.dur || 0;
  const make = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const go = make('button', { type: 'button', className: 'go', ariaLabel: 'Play' }), now = make('span', { textContent: '0:00' }), end = make('span', { textContent: clock(total()) });
  const bar = make('input', { type: 'range', min: 0, max: total() || 1, value: 0, step: 1, ariaLabel: 'Position in the episode' });
  const back = make('button', { type: 'button', className: 'skipb', textContent: '-15s', ariaLabel: 'Back 15 seconds' }), ahead = make('button', { type: 'button', className: 'skipb', textContent: '+30s', ariaLabel: 'Forward 30 seconds' });
  const rate = make('button', { type: 'button', textContent: '1x', ariaLabel: 'Playback speed, 1x' }), speeds = [1, 1.25, 1.5, 2];
  box.append(go, back, make('div', { className: 'track' }, bar, make('div', {}, now, end)), ahead, rate); box.classList.add('on');
  // Works before the file has loaded: wait for its length, then jump.
  const seek = t => { const set = () => { a.currentTime = Math.min(Math.max(0, t), total()); }; a.readyState ? set() : (a.addEventListener('loadedmetadata', set, { once: true }), a.preload = 'metadata', a.load()); };
  go.onclick = () => a.paused ? a.play().catch(() => { box.classList.remove('on'); [go, back, ahead, rate, box.querySelector('.track')].forEach(e => e.remove()); }) : a.pause();
  back.onclick = () => seek(a.currentTime - 15); ahead.onclick = () => seek(a.currentTime + 30);
  let drag = false; bar.oninput = () => { drag = true; now.textContent = clock(bar.value); }; bar.onchange = () => { drag = false; seek(+bar.value); };
  rate.onclick = () => { const r = speeds[(speeds.indexOf(a.playbackRate) + 1) % speeds.length]; a.playbackRate = a.defaultPlaybackRate = r; rate.textContent = r + 'x'; rate.ariaLabel = `Playback speed, ${r}x`; };
  const state = () => { go.ariaPressed = String(!a.paused); go.ariaLabel = a.paused ? 'Play' : 'Pause'; };
  a.addEventListener('play', state); a.addEventListener('pause', state);
  a.addEventListener('durationchange', () => { bar.max = total() || 1; end.textContent = clock(total()); });
  a.addEventListener('timeupdate', () => { if (!drag) { bar.value = a.currentTime; now.textContent = clock(a.currentTime); } });
});
// Video: load YouTube only when someone presses play, so pages stay fast.
document.querySelectorAll('[data-yt]').forEach(a => a.addEventListener('click', ev => {
  if (ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
  ev.preventDefault();
  tally('video/' + a.dataset.ep, 'Video play: ' + a.dataset.ep);
  document.querySelectorAll('audio').forEach(p => p.pause());
  const box = document.createElement('div'), f = document.createElement('iframe');
  box.className = 'yt';
  f.src = `https://www.youtube-nocookie.com/embed/${a.dataset.yt}?autoplay=1&rel=0`;
  f.title = 'Episode video'; f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'; f.allowFullscreen = true;
  f.referrerPolicy = 'strict-origin-when-cross-origin';
  box.append(f); a.replaceWith(box); f.focus();
}));
// Share button: the phone's share sheet, or copy the link on a computer.
document.querySelectorAll('[data-share]').forEach(b => b.addEventListener('click', async () => {
  const url = document.querySelector('link[rel=canonical]').href;
  if (navigator.share) return navigator.share({ title: document.title, url }).catch(() => {});
  try { await navigator.clipboard.writeText(url); b.textContent = 'Link copied'; } catch { b.textContent = 'Copy the address bar link'; }
  setTimeout(() => { b.textContent = 'Share'; }, 2500);
}));
// Transcript times jump the audio.
document.querySelectorAll('[data-seek]').forEach(b => b.addEventListener('click', () => {
  const p = document.querySelector('audio'); if (!p) return;
  const go = () => { p.currentTime = +b.dataset.seek; };
  if (p.readyState) go(); else p.addEventListener('loadedmetadata', go, { once: true });
  p.play().catch(() => {});
}));
// Search page
addEventListener('DOMContentLoaded', () => {
  const box = document.getElementById('search');
  if (!box || !window.PagefindUI) return;
  box.textContent = '';
  const ui = new PagefindUI({ element: '#search', bundlePath: box.dataset.bundle, showSubResults: false, showImages: false, resetStyles: false, translations: { placeholder: 'Search episodes and transcripts' } });
  const q = new URLSearchParams(location.search).get('q');
  if (q) ui.triggerSearch(q);
});
