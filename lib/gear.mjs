// Finds a picture for gear links that are new in the show notes. Each link is
// looked up once and remembered in data/gear-photos.json, so the robot does not
// run up clicks on the affiliate links. "check" marks a picture chosen by hand
// that should be compared once with where the link really goes.
const MAX_TRIES = 3;
const REI = /^https:\/\/(?:www\.)?rei\.com\/product\/([A-Z]?\d+)/i;

export async function findPhotos(gear, info, get = fetch) {
  let changed = false;
  for (const { link } of gear) {
    if (!link || (info[link]?.image && !info[link].check)) continue;
    const rec = info[link] ??= {};
    if ((rec.tries || 0) >= MAX_TRIES) continue;
    rec.tries = (rec.tries || 0) + 1; changed = true;
    try {
      const image = await lookUp(link, get);
      if (image) { rec.image = image; delete rec.check; delete rec.tries; }
    } catch (e) { console.warn(`::warning::No picture yet for ${link}: ${e.message}`); }
  }
  return changed;
}

async function lookUp(link, get) {
  let url = link;
  for (let hop = 0; hop < 6; hop++) {
    // REI's product number is in the address itself, so REI is never contacted.
    const rei = url.match(REI);
    if (rei) return `https://www.rei.com/media/product/${rei[1]}`;
    const r = await get(url, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
    const to = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && to) { url = new URL(to, url).href; continue; }
    if (!r.ok) throw new Error('answered ' + r.status);
    const tag = (await r.text()).match(/<meta\b[^>]*\bproperty=["']og:image["'][^>]*>/i)?.[0];
    const src = tag?.match(/\bcontent=["']([^"']+)/i)?.[1]?.replace(/&amp;/g, '&');
    return src ? new URL(src, url).href.replace(/^http:/, 'https:') : '';
  }
  return '';
}
