import { execFileSync } from 'node:child_process';
import { decode } from './feed.mjs';

// Reads the channel's public video list: no key, no account. If YouTube refuses
// the first way, the channel's own RSS (latest 15 uploads) still covers a week.
export async function listVideos(channelId, limit = 500) {
  const found = new Map();
  try {
    const out = execFileSync('yt-dlp', ['--flat-playlist', '-J', '--playlist-end', String(limit), `https://www.youtube.com/channel/${channelId}/videos`],
      { maxBuffer: 1e8, timeout: 180000, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const v of JSON.parse(out).entries || []) if (v?.id && v.title) found.set(v.id, { id: v.id, title: v.title, duration: v.duration || 0 });
    console.log(`YouTube: ${found.size} videos listed`);
  } catch (e) { console.warn('::warning::YouTube video list unavailable, using the channel RSS instead. ' + String(e.message).split('\n')[0]); }
  if (!found.size) try {
    const xml = await (await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`)).text();
    for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
      const id = m[1].match(/<yt:videoId>(.*?)</)?.[1], title = decode(m[1].match(/<title>(.*?)</)?.[1] || '');
      if (id && !/\/shorts\//.test(m[1])) found.set(id, { id, title, duration: 0 });
    }
    console.log(`YouTube RSS: ${found.size} videos listed`);
  } catch (e) { console.warn('::warning::YouTube RSS unavailable too: ' + e.message); }
  return [...found.values()];
}
