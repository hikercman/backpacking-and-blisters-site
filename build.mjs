// Turns the podcast feed into the whole website. Run by .github/workflows/monday.yml
import fs from 'node:fs';
import path from 'node:path';
import { parseFeed, splitNotes, gearList, withoutHost, esc, art, text } from './lib/feed.mjs';
import { listVideos } from './lib/youtube.mjs';
import { buildMatcher } from './lib/match.mjs';
import { findPhotos } from './lib/gear.mjs';

const cfg = JSON.parse(fs.readFileSync('site.config.json', 'utf8'));
const load = (f, d) => fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d;
const save = (f, d) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(d, null, 1) + '\n'); };
const SITE = (process.env.SITE_URL || cfg.url).replace(/\/$/, '').replace(/^http:/, 'https:');
const BASE = new URL(SITE + '/').pathname.replace(/\/$/, '');
const OUT = 'public', link = p => BASE + p, abs = p => SITE + p;
const prepareOnly = process.argv.includes('--prepare');

// ---- 1. gather --------------------------------------------------------------
const xml = process.env.FEED_FILE ? fs.readFileSync(process.env.FEED_FILE, 'utf8')
  : await fetch(cfg.feed).then(r => { if (!r.ok) throw new Error('Podcast feed answered ' + r.status); return r.text(); });
const { image: cover, episodes: all } = parseFeed(xml);
const known = load('data/episodes.json', {});
const knownCount = Object.keys(known).length;
// A half-empty feed must never wipe the site: stop, and last week's site stays up.
if (!all.length || all.length < knownCount * 0.8) throw new Error(`Feed has ${all.length} episodes but ${knownCount} are known. Stopping so nothing is lost.`);
// The newest episode with a proper gear list wins; if none has one, last week's list stays.
const gear = all.slice(0, 15).map(e => gearList(e.html)).find(g => g.length >= 5) || load('data/gear.json', []);
// Swaps made on the site hold even while the show notes still list the old item.
for (const g of gear) { const s = (cfg.gearSwaps || []).find(s => g.name.toLowerCase().includes(s.replace.toLowerCase())); if (s) Object.assign(g, { name: s.name, link: s.link }); }
if (gear.length) save('data/gear.json', gear);
// Items that are only on the website, added after the show notes' list.
if (gear.length) gear.push(...(cfg.gearExtras || []));
splitNotes(all);

// ---- 2. videos --------------------------------------------------------------
// The first pass matches the videos; the second (after transcribing) reuses them.
const overrides = { clip: {}, full: {}, ...load('data/video-overrides.json', {}) };
if (prepareOnly || !knownCount) {
  const videos = process.env.VIDEOS_FILE ? load(process.env.VIDEOS_FILE, []) : await listVideos(cfg.youtubeChannelId);
  const match = buildMatcher(all, videos);
  const used = new Set(Object.values(known).map(k => k.slug));
  const numbers = {}; for (const e of all) numbers[e.number] = (numbers[e.number] || 0) + 1;
  for (const e of all) {
    const rec = known[e.guid] ??= {};
    if (!rec.slug) {   // Fixed for good, so a retitled episode keeps its address.
      const s = e.title.replace(/^\d+\s*-\s*/, '').replace(/['\u2018\u2019]/g, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70) || 'episode';
      let slug = s, n = 2; while (used.has(slug)) slug = `${s}-${n++}`;
      used.add(slug); rec.slug = slug;
    }
    const videosOf = rec.videos ??= {}, recent = Date.now() - new Date(e.date) < 60 * 864e5;
    const found = e.date >= cfg.firstEpisodeWithVideo && (rec.checked === undefined || recent) ? match(e) : {};
    const pinned = kind => overrides[kind][e.date.slice(0, 10)] ?? (e.number && numbers[e.number] === 1 ? overrides[kind][e.number] : undefined);
    // Cuts are only looked for on recent episodes; older pairs were checked by hand.
    if (!recent) delete found.clip;
    for (const kind of ['clip', 'full']) {
      const forced = pinned(kind);
      if (forced !== undefined) videosOf[kind] = forced || null;
      else if (!videosOf[kind] && found[kind]) videosOf[kind] = found[kind].id;   // once found, it stays
    }
    if (videos.length) rec.checked = true;
  }
}
// Apple's public lookup gives a direct link for each of the newest 200 episodes.
if (prepareOnly && !process.env.FEED_FILE) try {
  const j = await (await fetch(`https://itunes.apple.com/lookup?id=${cfg.appleId}&media=podcast&entity=podcastEpisode&limit=200`)).json();
  for (const r of j.results) if (known[r.episodeGuid] && r.trackViewUrl) known[r.episodeGuid].apple = r.trackViewUrl.replace(/&uo=\d+/, '');
} catch (e) { console.warn('::warning::Apple links not refreshed: ' + e.message); }
const gearInfo = load('data/gear-photos.json', {});
if (prepareOnly && !process.env.FEED_FILE && await findPhotos(gear.filter(g => !g.image), gearInfo)) save('data/gear-photos.json', gearInfo);
const other = { clip: 'full', full: 'clip' };
for (const e of all) {
  const v = known[e.guid]?.videos || {}, kind = v[cfg.preferredVideo] ? cfg.preferredVideo : other[cfg.preferredVideo];
  Object.assign(e, { id: e.guid.replace(/[^\w-]/g, '_'), slug: known[e.guid]?.slug, apple: known[e.guid]?.apple || cfg.listen.apple, video: v[kind] ? { id: v[kind], kind, full: v.full } : null });
}
const eps = all.filter(e => e.slug);
save('data/episodes.json', known);
// Work list for the transcriber, newest first. Tracking prefixes are removed so
// the robot's own downloads do not run through the ad-measurement services.
save('.cache/audio.json', eps.map(e => ({ id: e.id, title: e.title, audio: e.audio.replace(/^https?:\/\/.*?(injector\.simplecastaudio\.com)/, 'https://$1') })));
if (prepareOnly) { console.log(`Ready: ${eps.length} episodes, ${eps.filter(e => e.video?.kind === 'full').length} with full videos, ${eps.filter(e => e.video?.kind === 'clip').length} with short cuts`); process.exit(0); }

// ---- 3. pages ---------------------------------------------------------------
fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync('assets', OUT + '/assets', { recursive: true, filter: f => !/assets[\\/]guides/.test(f) });
const urls = [];
const longDate = d => new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Denver' });
const mins = s => `${Math.max(1, Math.round(s / 60))} min`;
const clock = s => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const iso = s => `PT${Math.floor(s / 3600)}H${Math.floor(s % 3600 / 60)}M${s % 60}S`;
const cut = (s, n) => s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, '') + '\u2026';
const showTitle = e => e.title.replace(/^\d+\s*-\s*/, '').replace(/\s+l\s+/g, ' | ');
const json = o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;
for (const e of eps) e.topics = cfg.topics.filter(t => new RegExp(t.match, 'i').test(e.plain)).map(t => t.slug);

const ICONS = { 'Apple Podcasts': 'applepodcasts', Spotify: 'spotify', iHeart: 'iheartradio', YouTube: 'youtube', Patreon: 'patreon', Instagram: 'instagram', Facebook: 'facebook' };
const icon = n => ICONS[n] ? `<i class="ic" style="--i:url(${link(`/assets/icons/${ICONS[n]}.svg`)})" aria-hidden="true"></i>` : '';
const banner = (h, sub = '') => `<div class="banner"><div class="wrap"><h1>${h}</h1>${sub ? `<p>${sub}</p>` : ''}</div></div>`;
const nav = [['/episodes/', 'Episodes'], ['/watch/', 'Watch'], ['/topics/', 'Topics'], ...(gear.length ? [['/gear-we-use/', 'Gear<span class="wide"> We Use</span>']] : []), ['/search/', 'Search'], ['/about/', 'About']];
function page(url, { title, description, body, head = '', image = cover, index = true, type = 'website' }) {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(cut(description, 155))}">
<link rel="canonical" href="${abs(url)}">
${index ? '' : '<meta name="robots" content="noindex">'}
<meta property="og:type" content="${type}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(cut(description, 155))}"><meta property="og:url" content="${abs(url)}"><meta property="og:image" content="${esc(image)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${link('/assets/icon.png')}" type="image/png">
<link rel="alternate" type="application/rss+xml" title="${esc(cfg.name)}" href="${cfg.feed}">
<link rel="preload" href="${link('/assets/league-spartan.woff2')}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${link('/assets/site.css')}">
${head}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap">
<a class="brand" href="${link('/')}"><img src="${link('/assets/logo.png')}" alt="Backpacking and Blisters podcast" width="1159" height="407"></a>
<nav aria-label="Main">${nav.map(([h, n]) => `<a href="${link(h)}"${url.startsWith(h) ? ' aria-current="page"' : ''}>${n}</a>`).join('')}</nav>
<a class="btn ghost contact" href="mailto:${cfg.email}">Contact</a>
</div></header>
<main id="main">
${body}
</main>
<footer><div class="wrap">
<a href="${link('/')}"><img src="${link('/assets/logo.png')}" alt="Backpacking and Blisters podcast" width="1159" height="407" loading="lazy"></a>
<p class="foot-links">${[['Apple Podcasts', cfg.listen.apple], ['Spotify', cfg.listen.spotify], ['iHeart', cfg.listen.iheart], ['YouTube', cfg.listen.youtube], ...Object.entries(cfg.links)].map(([n, h]) => `<a href="${h}">${icon(n)}${n}</a>`).join('')}<a href="mailto:${cfg.email}">${cfg.email}</a></p>
<p class="small">\u00a9 ${new Date().getFullYear()} Backpacking and Blisters LLC</p>
</div></footer>
<script src="${link('/assets/site.js')}" defer></script>
<script>
// Videos open on YouTube, where the view counts and people can subscribe. (YouTube does not count views that autoplay inside another site.)
document.querySelectorAll('a.yt').forEach(a => a.addEventListener('click', () => { document.querySelectorAll('audio').forEach(p => p.pause()); try { window.goatcounter?.count?.({ path: 'video/' + a.dataset.ep, title: 'Video click: ' + a.dataset.ep, event: true }); } catch {} }));
</script>
${cfg.goatcounter ? `<script>window.goatcounter=${url === '/404.html' ? '{}' : JSON.stringify({ path: url })}</script>
<script data-goatcounter="https://${cfg.goatcounter}.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>` : ''}
</body>
</html>`;
  const f = path.join(OUT, url, url.endsWith('.html') ? '' : 'index.html');
  fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, html);
  if (index) urls.push(url);
}

const thumb = e => `<img src="${esc(art(e.image))}" width="480" height="480" alt="" loading="lazy">`;
const card = e => `<li class="card"><a href="${link(`/episodes/${e.slug}/`)}">${thumb(e)}<span class="card-text"><strong>${esc(showTitle(e))}</strong><span class="meta">${longDate(e.date)}, ${mins(e.duration)}</span></span></a></li>`;
const list = es => `<ul class="cards">${es.map(card).join('')}</ul>`;
const player = e => `<div class="player" data-dur="${e.duration}" data-ep="${e.slug}"><audio controls preload="none" src="${esc(e.audio)}" aria-label="Listen to ${esc(showTitle(e))}"></audio></div>`;
const video = (v, title, slug) => `<a class="yt" data-ep="${slug}" href="https://www.youtube.com/watch?v=${v.id}" target="_blank" rel="noopener" aria-label="Watch on YouTube: ${esc(title)}"><img src="https://i.ytimg.com/vi/${v.id}/hqdefault.jpg" alt="" width="480" height="360" loading="lazy"><span class="play">Watch on YouTube</span></a>`;
const listenOn = (apple = cfg.listen.apple, yt = true) => `<p class="listen">${[['Apple Podcasts', apple], ...(yt ? [['YouTube', cfg.listen.youtube]] : []), ['Spotify', cfg.listen.spotify], ['iHeart', cfg.listen.iheart]].map(([n, h]) => `<a class="btn" href="${esc(h)}">${icon(n)}${n}</a>`).join('')}</p>`;
const follow = heading => `<section class="follow"><div class="wrap"><h2>${heading}</h2><p>Follow the show for free and Monday's episode turns up by itself. Want more? <a href="${cfg.links.Patreon}">Bonus episodes are on Patreon</a>.</p>${listenOn()}</div></section>`;
const photo = (which, cls) => { const p = cfg.photos[which]; return p && fs.existsSync('assets/photos/' + p.file) ? `<img class="${cls}" src="${link('/assets/photos/' + p.file)}" alt="${esc(p.alt)}">` : ''; };

// Words the speech engine keeps mishearing, corrected on every page.
const fixes = (cfg.transcriptFixes || []).map(([from, to]) => [new RegExp(`\\b(?:${from})\\b`, 'gi'), to]);
const correct = t => fixes.reduce((a, [from, to]) => a.replace(from, to), t);
function transcript(e) {
  const t = load(`data/transcripts/${e.id}.json`, null);
  if (!t?.segments?.length) return `<section class="transcript"><h2>Transcript</h2><p class="muted">The transcript for this episode is still being made. It is added automatically with a Monday update.</p></section>`;
  const paras = []; let cur = null;
  for (const [start, , words] of t.segments) {      // New paragraph at a sentence end, roughly every 60 words.
    if (!cur || (cur.n >= 60 && /[.?!]["\u201d]?$/.test(cur.t)) || cur.n > 140) paras.push(cur = { s: start, t: '', n: 0 });
    cur.t += (cur.t ? ' ' : '') + words; cur.n += words.split(/\s+/).length;
  }
  return `<section class="transcript"><h2>Transcript</h2><p class="muted">Made automatically, so expect the odd misheard name. Pick a time to jump there in the audio. Times can be off by a little when the ads change.</p>
${paras.map(p => `<div class="para"><button type="button" data-seek="${Math.floor(p.s)}" aria-label="Play from ${clock(p.s)}">${clock(p.s)}</button><p>${esc(correct(p.t))}</p></div>`).join('\n')}</section>`;
}

eps.forEach((e, i) => {
  const url = `/episodes/${e.slug}/`, title = showTitle(e), v = e.video;
  const related = eps.filter(x => x !== e && x.topics.some(t => e.topics.includes(t)))
    .map(x => [x.topics.filter(t => e.topics.includes(t)).length * 100 - Math.abs(eps.indexOf(x) - i), x]).sort((a, b) => b[0] - a[0]).slice(0, 4).map(x => x[1]);
  const body = `<article data-pagefind-body>
<div class="banner ep-head"><div class="wrap"><img src="${esc(art(e.image))}" width="480" height="480" alt="" data-pagefind-ignore><div>
<p class="kicker">${e.number > 1 ? `Episode ${esc(e.number)}` : 'Episode'}</p>
<h1 data-pagefind-meta="title">${esc(title)}</h1>
<p class="meta"><time datetime="${e.date.slice(0, 10)}">${longDate(e.date)}</time>, ${mins(e.duration)}</p>
${player(e)}
<div class="ep-actions" data-pagefind-ignore>${listenOn(e.apple, false)}<button type="button" class="btn ghost" data-share>Share</button></div>
</div></div></div>
<div class="wrap ep">
${v ? `<section class="video" data-pagefind-ignore><h2>${v.kind === 'full' ? 'Watch the episode' : 'Watch the highlights'}</h2>
${video(v, title, e.slug)}
${v.kind === 'clip' && v.full ? `<p><a href="https://www.youtube.com/watch?v=${v.full}" target="_blank" rel="noopener">Full episode on YouTube</a></p>` : ''}<p><a class="btn" href="${cfg.listen.youtube}" target="_blank" rel="noopener">${icon('YouTube')}Subscribe on YouTube</a></p></section>` : ''}
<section class="notes">${e.notes || `<p>${esc(e.summary)}</p>`}
${e.topics.length ? `<p class="topics" data-pagefind-ignore>${cfg.topics.filter(t => e.topics.includes(t.slug)).map(t => `<a href="${link(`/topics/${t.slug}/`)}">${t.name}</a>`).join('')}</p>` : ''}
${e.extra ? `<details data-pagefind-ignore><summary>Gear, sponsors and links</summary><p class="muted">${esc(cfg.affiliateNote)}</p>${e.extra}</details>` : ''}</section>
${transcript(e)}
</div></article>
${follow('Liked this one?')}
<div class="wrap">
${related.length ? `<section><h2>More like this</h2>${list(related)}</section>` : ''}
<nav class="step" aria-label="Episode order">${eps[i + 1] ? `<a href="${link(`/episodes/${eps[i + 1].slug}/`)}"><span>Earlier</span>${esc(showTitle(eps[i + 1]))}</a>` : '<span></span>'}${eps[i - 1] ? `<a class="next" href="${link(`/episodes/${eps[i - 1].slug}/`)}"><span>Later</span>${esc(showTitle(eps[i - 1]))}</a>` : ''}</nav>
</div>`;
  const ld = [{ '@context': 'https://schema.org', '@type': 'PodcastEpisode', name: title, url: abs(url), datePublished: e.date.slice(0, 10), timeRequired: iso(e.duration), description: cut(e.summary, 500), image: art(e.image), ...(e.number > 1 ? { episodeNumber: +e.number } : {}), associatedMedia: { '@type': 'MediaObject', contentUrl: e.audio }, partOfSeries: { '@type': 'PodcastSeries', name: cfg.name, url: abs('/') } }];
  if (v) ld.push({ '@context': 'https://schema.org', '@type': 'VideoObject', name: title, description: cut(e.summary, 500), thumbnailUrl: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`, uploadDate: e.date, embedUrl: `https://www.youtube.com/embed/${v.id}` });
  page(url, { title: `${title} | ${cfg.name}`, description: e.summary, body, image: v ? `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg` : art(e.image, 640), type: 'article', head: ld.map(json).join('\n') });
});

// Home, archive, topics, search, about
const top = eps[0], topicCount = t => eps.filter(e => e.topics.includes(t.slug)).length;
const topicLinks = `<ul class="signs">${cfg.topics.filter(topicCount).map(t => `<li><a href="${link(`/topics/${t.slug}/`)}">${t.name}<span>${topicCount(t)}</span></a></li>`).join('')}</ul>`;
const searchForm = `<form class="find" action="${link('/search/')}" role="search"><label for="q">Search every episode and transcript</label><div><input id="q" name="q" type="search" placeholder="bear canister, Wind River, quilt"><button class="btn">Search</button></div></form>`;
const starters = cfg.startHere.map(n => eps.find(e => e.number === n)).filter(Boolean);
const press = cfg.press ? `<p class="meta" style="font-size:1rem;margin:1.2rem 0 0">Named one of the <a href="${esc(cfg.press.link)}" target="_blank" rel="noopener">${esc(cfg.press.text)}</a> by ${esc(cfg.press.by)}</p>` : '';
const mail = (subject, label) => `<a href="mailto:${cfg.email}?subject=${encodeURIComponent(subject)}">${label}</a>`;
page('/', {
  title: `${cfg.name}: A Backpacking & Hiking Podcast with a Sense of Humor`, description: `A funny backpacking and hiking podcast and YouTube channel. ${eps.length} episodes on gear, trip planning, trail food and what goes wrong out there.`,
  head: json({ '@context': 'https://schema.org', '@type': 'PodcastSeries', name: cfg.name, url: abs('/'), description: cfg.tagline, image: cover, webFeed: cfg.feed, sameAs: [...Object.values(cfg.listen), ...Object.values(cfg.links)] }),
  body: `<style>
.hero .wrap{align-content:end}.hero .hero-listen{grid-column:2;grid-row:2}.hero .sub{grid-column:1;grid-row:2;align-self:start;justify-self:start;background:var(--blue);border-color:var(--blue);color:#fff;font-size:1.15rem;padding:.6rem 1.25rem}.hero .sub:hover{background:#fff;border-color:#fff;color:#00264d}
@media (max-width:62rem){.hero .hero-listen{grid-column:1;grid-row:auto}.hero .sub{grid-row:auto;order:3;margin-top:1.2rem}}
</style><section class="hero">${fs.existsSync('assets/photos/welcome-2200.webp') ? `<picture><img src="${link('/assets/photos/welcome-2200.webp')}" srcset="${link('/assets/photos/welcome-1100.webp')} 1100w, ${link('/assets/photos/welcome-2200.webp')} 2200w" sizes="100vw" width="2200" height="1238" alt="${esc(cfg.photos.welcome.alt)}" fetchpriority="high"></picture>` : ''}<div class="wrap">
<div><h1>${esc(cfg.tagline)}</h1><p>${esc(cfg.welcome)}</p></div>
<a class="btn sub" href="${esc(cfg.listen.youtube)}" target="_blank" rel="noopener">${icon('YouTube')}Subscribe on YouTube</a>
<div class="hero-listen">${listenOn()}${press}</div>
</div></section>
<section class="latest"><div class="wrap">${top.video ? video(top.video, showTitle(top), top.slug) : `<img class="plain" src="${esc(art(top.image, 640))}" width="640" height="640" alt="">`}
<div><p class="kicker">New this week</p><h2><a href="${link(`/episodes/${top.slug}/`)}">${esc(showTitle(top))}</a></h2>
<p>${esc(cut(text(withoutHost(esc(top.summary), cfg.keepOffWelcomePage)), 210))}</p>${player(top)}<p class="more"><a href="${link(`/episodes/${top.slug}/`)}">Show notes and transcript</a></p></div></div></section>
<div class="wrap">
${starters.length ? `<section><h2>New here? Start with our most watched</h2>${list(starters)}</section>` : ''}
${searchForm}
<section><h2>Recent episodes</h2>${list(eps.slice(1).filter(e => !starters.includes(e)).slice(0, 8))}<p class="more"><a href="${link('/episodes/')}">See all ${eps.length} episodes</a></p></section>
<section><h2>Pick a trail</h2>${topicLinks}</section>
<section class="hosts"><div class="faces">${cfg.hosts.filter(h => fs.existsSync('assets/photos/' + h.photo)).map(h => `<img src="${link('/assets/photos/' + h.photo)}" alt="${esc(h.alt)}" loading="lazy">`).join('')}</div><div><h2>Meet Carl and Jesse</h2><p>${esc(cfg.aboutIntro)}</p><p class="more"><a href="${link('/about/')}">More about the show</a></p></div></section></div>
${follow('Never miss a Monday')}`,
});
const filmed = eps.filter(e => e.video).slice(0, 48);
page('/watch/', { title: `Backpacking YouTube Channel | ${cfg.name}`, description: `Watch the ${cfg.name} YouTube channel: backpacking and hiking videos on gear, trail skills, expert guests and trip stories.`,
  body: `${banner('Watch the show', `Our backpacking and hiking YouTube channel has a new video every Monday.</p><p><a class="btn" href="${cfg.listen.youtube}">${icon('YouTube')}Subscribe on YouTube</a>`)}<div class="wrap">
<ul class="videos">${filmed.map(e => `<li><a class="yt" data-ep="${e.slug}" href="https://www.youtube.com/watch?v=${e.video.id}" target="_blank" rel="noopener" aria-label="Watch on YouTube: ${esc(showTitle(e))}"><img src="https://i.ytimg.com/vi/${e.video.id}/hqdefault.jpg" alt="" width="480" height="360" loading="lazy"><span class="play">Watch on YouTube</span></a><a class="vt" href="${link(`/episodes/${e.slug}/`)}">${esc(showTitle(e))}</a></li>`).join('')}</ul></div>${follow('Rather listen?')}` });
const PER = 40, pages = Math.ceil(eps.length / PER), pageUrl = n => n === 1 ? '/episodes/' : `/episodes/page/${n}/`;
for (let n = 1; n <= pages; n++) page(pageUrl(n), {
  title: `All Podcast Episodes${n > 1 ? `, Page ${n}` : ''} | ${cfg.name}`, description: `Every episode of ${cfg.name}, newest first, with audio, video and transcripts.`,
  body: `${banner('All episodes', `${eps.length} and counting. Every one has the audio, show notes and, where there is one, the video.`)}<div class="wrap">${n === 1 ? searchForm : ''}${list(eps.slice((n - 1) * PER, n * PER))}
<nav class="pages" aria-label="Pages">${Array.from({ length: pages }, (_, k) => `<a href="${link(pageUrl(k + 1))}"${k + 1 === n ? ' aria-current="page"' : ''}>${k + 1}</a>`).join('')}</nav></div>`,
});
page('/topics/', { title: `Topics | ${cfg.name}`, description: 'Find episodes by subject, from ultralight gear to Bigfoot.', body: `${banner('Pick a trail', 'Every episode, sorted by what you want to talk about.')}<div class="wrap"><section>${topicLinks}</section></div>` });
for (const t of cfg.topics.filter(topicCount)) page(`/topics/${t.slug}/`, {
  title: `${t.name} episodes | ${cfg.name}`, description: `${topicCount(t)} episodes about ${t.name.toLowerCase()} from ${cfg.name}, with audio, video and transcripts.`,
  body: `${banner(t.name, `${topicCount(t)} episodes, newest first.`)}<div class="wrap">${list(eps.filter(e => e.topics.includes(t.slug)))}</div>`,
});
if (gear.length) page('/gear-we-use/', { title: `Gear We Use | ${cfg.name}`, description: `The backpacking gear Carl and Jesse use and recommend: ${gear.slice(0, 6).map(g => g.category.toLowerCase()).join(', ')} and more.`,
  body: `${banner('Gear We Use', 'Our favorite backpacking gear.')}<div class="wrap" data-pagefind-body><p class="muted">${esc(cfg.affiliateNote)}</p>
<ul class="gear">${gear.map(g => {
    const info = g.image ? g : gearInfo[g.link || g.name] || {}, href = g.link || info.link, name = (cfg.gearNameFixes || []).reduce((a, [from, to]) => a.replaceAll(from, to), g.name);
    const inner = `<span class="gear-photo${info.fill ? ' fill' : ''}">${info.image ? `<img src="${esc(info.image)}" alt=""${typeof info.fill === 'string' ? ` style="object-position:${esc(info.fill)}"` : ''} loading="lazy" onerror="this.remove()">` : ''}</span><span class="gear-cat">${esc(g.category)}</span><strong>${esc(name)}</strong>`;
    return `<li>${href ? `<a href="${esc(href)}" target="_blank" rel="noopener${g.link ? ' sponsored' : ''}" data-gear="${esc(name)}">${inner}</a>` : `<div>${inner}</div>`}</li>`;
  }).join('')}</ul></div>${follow('Hear how it holds up')}` });
page('/search/', { title: `Search | ${cfg.name}`, description: 'Search every episode and transcript.', index: false,
  head: `<link rel="stylesheet" href="${link('/pagefind/pagefind-ui.css')}">`,
  body: `${banner('Search')}<div class="wrap"><div id="search" data-bundle="${link('/pagefind/')}"><p class="muted">Loading search. It needs JavaScript turned on.</p></div></div><script src="${link('/pagefind/pagefind-ui.js')}" defer></script>` });
page('/about/', { title: `About the Podcast | ${cfg.name}`, description: cfg.aboutIntro, body: `${banner('Welcome to the B&amp;B family', esc(cfg.aboutIntro))}<div class="wrap about">
<div class="people">${cfg.hosts.map(h => `<section>${fs.existsSync('assets/photos/' + h.photo) ? `<img src="${link('/assets/photos/' + h.photo)}" alt="${esc(h.alt)}">` : ''}<h2>${h.name}</h2><p>${esc(h.bio)}</p></section>`).join('')}</div>
${press ? `<section>${press.replace('margin:1.2rem 0 0','margin:0')}</section>` : ''}<section class="talk"><div><h2 id="contact">Contact</h2><p>Email us at <a href="mailto:${cfg.email}">${cfg.email}</a>.</p>
<ul><li>${mail('A question for the show', 'Ask a question')} and we may answer it on an episode.</li><li>${mail('Guest idea', 'Suggest a guest')}, including yourself.</li><li>${mail('Sponsoring the show', 'Sponsor the show')} if you make something backpackers need.</li></ul></div>${photo('group', 'talk-photo')}</section></div>${follow('Come along')}` });
page('/404.html', { title: `Page not found | ${cfg.name}`, description: 'Page not found.', index: false, body: `${banner("You're off trail")}<div class="wrap"><p>That page isn't here. Search for it, or go back to <a href="${link('/episodes/')}">all episodes</a>.</p>${searchForm}</div>` });
for (const [from, to] of Object.entries({ '/contact': '/about/', ...cfg.redirects })) {
  fs.mkdirSync(OUT + from, { recursive: true });
  fs.writeFileSync(`${OUT}${from}/index.html`, `<!doctype html><title>Moved</title><link rel="canonical" href="${abs(to)}"><meta http-equiv="refresh" content="0;url=${link(to)}"><a href="${link(to)}">This page moved</a>`);
}
fs.writeFileSync(OUT + '/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `<url><loc>${esc(abs(u))}</loc></url>`).join('\n')}\n</urlset>\n`);
fs.writeFileSync(OUT + '/robots.txt', `User-agent: *\nAllow: /\nSitemap: ${abs('/sitemap.xml')}\n`);

// ---- 4. report --------------------------------------------------------------
const has = e => fs.existsSync(`data/transcripts/${e.id}.json`), since = eps.filter(e => e.date >= cfg.firstEpisodeWithVideo);
const report = `## Site update\n\n- ${eps.length} episode pages\n- ${eps.filter(has).length} with transcripts\n- ${eps.filter(e => e.video?.kind === 'clip').length} showing the short cut\n- ${eps.filter(e => e.video?.kind === 'full').length} showing the full episode, because no cut was found\n\n### No matching video found\n${since.filter(e => !e.video).map(e => `- #${e.number} ${e.title}`).join('\n') || 'None'}\n\nTo fix a pairing, add the episode number and video ID to data/video-overrides.json.\n`;
fs.writeFileSync('.cache/report.md', report); console.log(report);
