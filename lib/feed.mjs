import { XMLParser } from 'fast-xml-parser';
import { seconds } from './match.mjs';

const arr = x => (x == null ? [] : Array.isArray(x) ? x : [x]);
const str = x => (x == null ? '' : typeof x === 'object' ? String(x['#text'] ?? '') : String(x)).trim();
export const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '\u2019', lsquo: '\u2018', rdquo: '\u201d', ldquo: '\u201c', hellip: '\u2026', ndash: '\u2013', mdash: '\u2014' };
export const decode = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, c) => {
  if (c[0] !== '#') return NAMED[c.toLowerCase()] ?? m;
  const n = /^#x/i.test(c) ? parseInt(c.slice(2), 16) : +c.slice(1);
  return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
});
export const text = html => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

export function parseFeed(xml) {
  const ch = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false, processEntities: false, isArray: n => n === 'item' }).parse(xml)?.rss?.channel;
  if (!ch) throw new Error('That address did not return a podcast feed.');
  const image = ch['itunes:image']?.['@href'] || str(ch.image?.url);
  const episodes = arr(ch.item).filter(i => i.enclosure?.['@url']).map(i => ({
    guid: str(i.guid) || i.enclosure['@url'],
    number: str(i['itunes:episode']),
    title: decode(str(i.title)).replace(/\s+/g, ' '),
    date: new Date(str(i.pubDate)).toISOString(),
    duration: seconds(str(i['itunes:duration'])),
    audio: decode(i.enclosure['@url']),
    image: decode(i['itunes:image']?.['@href'] || image || ''),
    html: str(i['content:encoded']) || str(i.description),
  })).sort((a, b) => b.date.localeCompare(a.date));
  return { image: decode(image || ''), episodes };
}

// Simplecast serves the artwork in fixed sizes; 480px is plenty for the site.
export const art = (url, px = 480) => url.replace(/\/\d+x\d+\//, `/${px}x${px}/`);

// ---- show notes -------------------------------------------------------------
// Most of each description is the same sponsor and gear block. Keep what is
// unique to the episode up top and tuck the repeated part away, so Google does
// not see hundreds of near-identical pages.
function blocks(html) {
  return html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .split(/<\/?(?:p|div|ul|ol|li|h\d|br|blockquote)\b[^>]*>/i)
    .map(b => b.trim()).filter(b => text(b));
}
const key = b => text(b).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const DROP = /^hosted by simplecast|^learn more about your ad choices|^to react publicly|^(instagram|facebook|email)\s*:?|^or email|@backpackingandblisterspodcast|^https?:\/\/www\.facebook\.com|please check out our website|^(best )?(backpacking|hiking) (gear|trip planning)( best| backpacking| hiking| gear| trip planning)*$/i;
const HEAD = /^(some of (the )?)?(backpacking )?(topics?|items)\b.*(discussed|covered|show|episode)?:?$/i;
const EXTRA = /^our favorite gear|^get (more|bonus)|^(find|check out) .*(sponsor|partner)|^the .summit answer/i;

function cleanLink(href) {
  let u = decode(href).replace(/(%20|\s)+$/g, '').trim();
  if (/^mailto:@/i.test(u)) return 'https://www.instagram.com/' + u.slice(8) + '/';
  if (/^mailto:/i.test(u)) return u;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u) && /^[\w-]+(\.[\w-]+)+/.test(u)) u = 'https://' + u;
  try { const p = new URL(u); return /^https?:$/.test(p.protocol) ? p.href : ''; } catch { return ''; }
}
function inline(b) {
  // Rebuild from scratch: plain text, plus links and emphasis we recognise.
  let out = '', open = [];
  for (const part of b.split(/(<[^>]+>)/)) {
    if (!part.startsWith('<')) { out += esc(decode(part)); continue; }
    const m = part.match(/^<(\/?)(\w+)/); if (!m) continue;
    const tag = { b: 'strong', strong: 'strong', i: 'em', em: 'em', a: 'a' }[m[2].toLowerCase()];
    if (!tag) continue;
    if (m[1]) { if (open.at(-1) === tag) { out += `</${tag}>`; open.pop(); } continue; }
    if (tag === 'a') {
      const h = cleanLink((part.match(/href=["']([^"']*)/i) || [])[1] || '');
      if (!h || open.includes('a')) continue;
      out += `<a href="${esc(h)}" rel="noopener${/pxf\.io|alnk\.to|bit\.ly/.test(h) ? ' sponsored' : ''}">`;
    } else out += `<${tag}>`;
    open.push(tag);
  }
  while (open.length) out += `</${open.pop()}>`;
  return out.trim();
}

// The "Our Favorite Gear" list: one "Category: linked name" per line.
export function gearList(html) {
  const out = []; let on = false;
  for (const b of blocks(html)) {
    const t = text(b);
    if (/^our favorite gear\b/i.test(t)) { on = true; continue; }
    if (!on) continue;
    const m = t.match(/^([^:]{2,40}):\s*(.{2,90})$/); if (!m || DROP.test(t) || EXTRA.test(t)) break;
    out.push({ category: m[1].trim(), name: m[2].trim(), link: cleanLink((b.match(/href=["']([^"']*)/i) || [])[1] || '') });
  }
  return out;
}

// Used only for the episode blurb on the welcome page; episode pages keep their
// original notes. Takes out a former co-host: "X and Carl discuss" becomes
// "The hosts discuss"; other sentences about them are left out. A guest who
// happens to share the first name ("Derek Roedel") is untouched.
export function withoutHost(b, name) {
  if (!name) return b;
  const lone = new RegExp(`\\b${name}\\b(?!\\s+[A-Z][a-z]+(?:\\s+(?:joins|joined)))`);
  if (!lone.test(b)) return b;
  const and = '\\s*(?:,|and|&amp;|&)\\s*';
  b = b.replace(new RegExp(`\\b([Bb])oth (?:${name}${and}Carl|Carl${and}${name})\\b`, 'g'), '$1oth hosts')
    .replace(new RegExp(`\\b(?:${name}${and}Carl|Carl${and}${name})\\b`, 'g'), 'the hosts')
    .replace(/the hosts(['\u2018\u2019]|&#39;|&rsquo;)s\b/g, "the hosts'")
    .replace(/(^|[.!?\u2026]["\u201d)]?\s+|>\s*)the hosts/g, '$1The hosts');
  if (!lone.test(b)) return b;
  if (/<a\b/i.test(b)) return '';
  return (text(b).match(/[^.!?\u2026]+(?:[.!?\u2026]+["'\u201d\u2019)]*|$)/g) || []).filter(x => !lone.test(x)).map(x => esc(x.trim())).join(' ');
}

export function splitNotes(episodes) {
  const seen = new Map();
  const all = episodes.map(e => blocks(e.html));
  for (const bs of all) for (const k of new Set(bs.map(key))) seen.set(k, (seen.get(k) || 0) + 1);
  episodes.forEach((e, n) => {
    const main = [], extra = []; let gear = false;
    for (const b of all[n]) {
      const t = text(b);
      if (DROP.test(t)) continue;
      const bullet = /^\s*[-\u2022\u2013]/.test(t), head = HEAD.test(t) && t.length < 80;
      if (EXTRA.test(t)) gear = true;
      const repeated = seen.get(key(b)) >= 8 && !bullet && !head;
      const item = { html: inline(b).replace(/^((?:<\w[^>]*>)?)\s*[-\u2022\u2013]\s*/, '$1'), bullet, head };
      (gear || repeated ? extra : main).push(item);
    }
    e.notes = render(main); e.extra = render(extra);
    e.summary = main.filter(b => !b.head && !b.bullet).map(b => text(b.html)).join(' ') || e.title;
    e.plain = e.title + ' ' + main.map(b => text(b.html)).join(' ');
    delete e.html;
  });
}
function render(items) {
  let out = '', list = false;
  for (const i of items) {
    if (i.bullet !== list) { out += i.bullet ? '<ul>' : '</ul>'; list = i.bullet; }
    out += i.bullet ? `<li>${i.html}</li>` : i.head ? `<h3>${text(i.html).replace(/:$/, '')}</h3>` : `<p>${i.html}</p>`;
  }
  return out + (list ? '</ul>' : '');
}
