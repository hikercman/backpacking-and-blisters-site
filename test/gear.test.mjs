import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { gearList } from '../lib/feed.mjs'; import { findPhotos } from '../lib/gear.mjs';
const html = '<p>Hello: <a href="https://x.com">not gear</a></p>' + fs.readFileSync('test/gear-notes.html', 'utf8');
test('gear list: categories, names and links, stopping where the list ends', () => {
  const g = gearList(html + '<br/><p>Hosted by Simplecast, see: more</p><p>Stove: x y</p>');
  assert.equal(g.length, 14);
  assert.deepEqual(g[0], { category: 'Quilt', name: 'Enlightened Equipment Revelation Quilt', link: 'https://enlightenedequipment.com/revelation-sleeping-quilt/' });
  assert.deepEqual(g[2], { category: 'Ultralight Backpack', name: 'Zpacks Arc Haul', link: '' });
  assert.equal(g[11].link, 'https://rei.pxf.io/enXOoX'); });
const reply = (status, h = {}, body = '') => ({ status, ok: status === 200, headers: { get: k => h[k] ?? null }, text: async () => body });
test('pictures: REI is read from the address only, others from og:image, each once', async () => {
  const asked = [], get = async u => { asked.push(u); return u.includes('pxf') ? (u.endsWith('hop') ? reply(302, { location: 'https://www.rei.com/product/C00138/biolite?x=1' }) : reply(307, { location: '/hop' })) : u.includes('shop') ? reply(200, {}, '<meta property="og:image" content="//cdn.shop/a.jpg?a=1&amp;b=2">') : reply(403); };
  const info = { 'https://rei.pxf.io/a': { image: 'guess', check: true }, 'https://ok.com': { image: 'k' } };
  const gear = ['https://rei.pxf.io/a', 'https://ok.com', 'https://shop.com/p', 'https://bad.com', ''].map(link => ({ link }));
  for (let i = 0; i < 5; i++) await findPhotos(gear, info, get);
  assert.deepEqual(info['https://rei.pxf.io/a'], { image: 'https://www.rei.com/media/product/C00138' });
  assert.equal(info['https://shop.com/p'].image, 'https://cdn.shop/a.jpg?a=1&b=2');
  assert.equal(asked.filter(u => u.includes('rei.com')).length, 0); assert.equal(asked.filter(u => u.includes('bad')).length, 3); assert.equal(asked.filter(u => u.includes('shop')).length, 1); });
