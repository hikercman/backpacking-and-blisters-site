// Pairs each podcast episode with its YouTube video.
//
// The channel posts a ~10 minute cut on release day and the full episode a few
// days later, sometimes under the very same title. Titles decide which videos
// belong to an episode; running time only sorts the short cut from the full one.

const NOISE = new Set(('a an the and or of to in on at for with w by from is are was were be been do does did this that these those ' +
  'your you youre our we i my it its here heres how what why when who which one will just s t re ll ve l feat ft via podcast episode ep full part').split(' '));

// 1.0 is an identical title. Below this it is safer to show no video.
const MIN_SCORE = 0.68;
// Short cuts go up on release day, so only the newest uploads can be one.
// Without this, a similar title from years apart could borrow the wrong cut.
const NEWEST = 40;

export function words(title) {
  return title.toLowerCase()
    .replace(/&amp;/g, '&').replace(/&#39;|[\u2018\u2019'`]/g, '').replace(/&quot;|["\u201c\u201d]/g, ' ')
    .replace(/\bfull episode\b/g, ' ')
    .replace(/\(?\b(throwback|bonus) thursday\b( episode)?!?\)?|\(tt\)/g, ' ')
    .replace(/\(?\b(podcast )?episode \d+\)?/g, ' ').replace(/^ep\s?\d+\b/, ' ').replace(/^\W*\d+\s+[-\u2013]\s+/, ' ')
    .replace(/(\d),(\d{3})\b/g, '$1$2').replace(/\b(\d+)k\b/g, '$1000')
    .replace(/[^a-z0-9+]+/g, ' ').trim().split(' ')
    .map(w => w.length > 4 ? w.replace(/(?<=[^s])s$/, '') : w)
    .filter(w => w && !NOISE.has(w));
}

export function seconds(t) {
  if (typeof t === 'number') return t;
  if (!t) return 0;
  return String(t).split(':').reduce((a, b) => a * 60 + (+b || 0), 0);
}

export function buildMatcher(episodes, videos) {
  // Rare words ("lagina", "cleghorn") count for much more than "backpacking".
  const df = new Map();
  const docs = [...episodes, ...videos].map(x => new Set(words(x.title)));
  for (const d of docs) for (const w of d) df.set(w, (df.get(w) || 0) + 1);
  const idf = w => Math.log(1 + docs.length / (1 + (df.get(w) || 0)));
  const vids = videos.map((v, i) => ({ ...v, newest: i < NEWEST, sec: seconds(v.duration), set: new Set(words(v.title)) }));
  const sum = s => [...s].reduce((a, w) => a + idf(w), 0);

  return function match(ep) {
    const set = new Set(words(ep.title)), total = sum(set), sec = seconds(ep.duration);
    let full = null, clip = null;
    for (const v of vids) {
      const shared = [...set].filter(w => v.set.has(w));
      if (!shared.length || (shared.length < 2 && Math.max(set.size, v.set.size) > 2)) continue;
      const got = shared.reduce((a, w) => a + idf(w), 0);
      const dice = 2 * got / (total + sum(v.set));
      const contain = got / Math.min(total, sum(v.set));
      const score = 0.65 * dice + 0.35 * contain * Math.min(1, shared.length / 3);
      const hit = { id: v.id, title: v.title, score };
      const ratio = sec && v.sec ? v.sec / sec : 0;
      const saysFull = /\bfull episode\b/i.test(v.title);
      // Titles rank first; running time only sorts full episodes from short cuts.
      if (v.sec ? ratio >= 0.6 && ratio <= 1.8 : saysFull) {
        if (score >= MIN_SCORE && (!full || score > full.score)) full = hit;
      } else if (v.sec ? v.sec >= 180 && ratio < 0.6 : true) {
        if (v.newest && score >= MIN_SCORE && (!clip || score > clip.score)) clip = hit;
      }
    }
    return { clip, full };
  };
}
