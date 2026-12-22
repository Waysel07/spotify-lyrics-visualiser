// LRC parsing, timeline building and LRCLIB lookups.

const API = 'https://lrclib.net/api';
const CACHE_PREFIX = 'slv:lyr:';
const CACHE_INDEX = 'slv:lyr-index';
const CACHE_LIMIT = 80;
const NOT_FOUND_TTL = 24 * 3600 * 1000;
export const GAP_THRESHOLD = 5;

const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/y;

/** Parses LRC text into [{time, text}] sorted by time. Empty text marks the end of the previous line. */
export function parseLRC(lrc) {
  const entries = [];
  let offset = 0;
  for (const raw of String(lrc || '').split(/\r?\n/)) {
    const line = raw.trim();
    const meta = /^\[offset:\s*([+-]?\d+)\s*\]$/i.exec(line);
    if (meta) {
      offset = Number(meta[1]) / 1000;
      continue;
    }
    const times = [];
    TIME_TAG.lastIndex = 0;
    let end = 0;
    let m;
    while ((m = TIME_TAG.exec(line))) {
      const fraction = m[3] ? Number(`0.${m[3]}`) : 0;
      times.push(Number(m[1]) * 60 + Number(m[2]) + fraction);
      end = TIME_TAG.lastIndex;
    }
    if (!times.length) continue;
    const text = line.slice(end).replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').replace(/\s+/g, ' ').trim();
    for (const time of times) entries.push({ time, text });
  }
  return entries
    .map((e) => ({ time: Math.max(0, e.time - offset), text: e.text }))
    .sort((a, b) => a.time - b.time);
}

/** Roughly how long a line takes to sing, used when the next timestamp is far away. */
const sungEstimate = (text) => 1.2 + text.length * 0.11;

/**
 * Turns parsed entries into display items covering the song:
 * {type: 'line', start, sweepEnd, text} and {type: 'gap', start, end} for instrumental breaks.
 */
export function buildTimeline(entries, duration = 0) {
  const items = [];
  const lines = entries.map((e, index) => ({ ...e, index })).filter((e) => e.text);
  if (!lines.length) return items;

  const gap = (start, end) => {
    if (end - start > GAP_THRESHOLD) items.push({ type: 'gap', start, end });
  };
  gap(0, lines[0].time);

  lines.forEach((line, i) => {
    const nextLine = lines[i + 1];
    const nextEntry = entries[line.index + 1];
    const songEnd = duration > line.time ? duration : line.time + sungEstimate(line.text) + 1;
    const until = nextEntry ? nextEntry.time : songEnd;
    const available = Math.max(0, until - line.time);
    const estimate = sungEstimate(line.text);
    const stretched = available > estimate + GAP_THRESHOLD;
    const sweepEnd = line.time + (stretched ? estimate : Math.max(0.35, available * 0.92));
    items.push({ type: 'line', start: line.time, sweepEnd, text: line.text });

    const lineEnd = stretched ? sweepEnd + 0.4 : until;
    gap(lineEnd, nextLine ? nextLine.time : songEnd);
  });
  return items;
}

/** Index of the item playing at time t, or -1 before the first one. */
export function indexAt(timeline, t) {
  let lo = 0;
  let hi = timeline.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (timeline[mid].start <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** Drops "- Remastered 2011", "(feat. X)" and similar, which LRCLIB often doesn't have. */
export function cleanTitle(title) {
  return String(title)
    .replace(/\s*[([](?:feat|ft|with)\.?\s[^)\]]*[)\]]/gi, '')
    .replace(/\s+-\s+(?=[^-]*(?:remaster|version|edit|mix|mono|stereo|live|bonus|deluxe|anniversary|soundtrack|from ")).*$/i, '')
    .replace(/\s*[([][^)\]]*(?:remaster|radio edit|single version)[^)\]]*[)\]]/gi, '')
    .trim() || String(title);
}

/** Converts an LRCLIB record to what the stage can show. */
export function fromRecord(record, duration) {
  if (!record) return { type: 'none' };
  // Timestamps from a very different cut of the song would be wrong, so fall back to plain text.
  const sameCut = !duration || !record.duration || Math.abs(record.duration - duration) <= 10;
  if (record.syncedLyrics && sameCut) {
    const entries = parseLRC(record.syncedLyrics);
    if (entries.some((e) => e.text)) return { type: 'synced', entries };
  }
  const plain = record.plainLyrics
    || String(record.syncedLyrics || '').replace(/\[[^\]]*\]/g, '');
  if (plain.trim()) return { type: 'plain', lines: plain.trim().split(/\r?\n/).map((l) => l.trim()) };
  if (record.instrumental) return { type: 'instrumental' };
  return { type: 'none' };
}

/** Best search hit: synced lyrics first, then closest duration. */
export function pickRecord(records, duration) {
  const score = (r) => {
    const delta = duration && r.duration ? Math.abs(r.duration - duration) : 0;
    let value = -Math.min(delta, 120);
    if (r.syncedLyrics && delta <= 3) value += 1000;
    else if (r.syncedLyrics && delta <= 10) value += 500;
    else if (r.plainLyrics && delta <= 30) value += 200;
    else if (r.instrumental && delta <= 3) value += 100;
    return value;
  };
  return [...records].sort((a, b) => score(b) - score(a))[0] || null;
}

async function getJSON(url, signal) {
  const timeout = AbortSignal.timeout ? AbortSignal.timeout(15000) : null;
  const combined = timeout && AbortSignal.any ? AbortSignal.any([signal, timeout].filter(Boolean)) : signal;
  const res = await fetch(url, { signal: combined });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`LRCLIB answered ${res.status}`);
  return res.json();
}

export async function searchSongs(query, signal) {
  return (await getJSON(`${API}/search?${new URLSearchParams({ q: query })}`, signal)) || [];
}

async function lookup(track, signal) {
  const duration = Math.round(track.duration || 0);
  const exact = new URLSearchParams({
    track_name: track.title,
    artist_name: track.artist,
    album_name: track.album || '',
    duration: String(duration),
  });
  let record = null;
  if (track.album && duration) record = await getJSON(`${API}/get?${exact}`, signal);
  if (record?.syncedLyrics) return record;

  const titles = [...new Set([track.title, cleanTitle(track.title)])];
  for (const title of titles) {
    const query = new URLSearchParams({ track_name: title, artist_name: track.artist });
    const hit = pickRecord((await getJSON(`${API}/search?${query}`, signal)) || [], duration);
    if (hit?.syncedLyrics) return hit;
    record ||= hit;
  }
  return record;
}

const memory = new Map();

function readCache(key) {
  if (memory.has(key)) return memory.get(key);
  try {
    const stored = JSON.parse(localStorage.getItem(CACHE_PREFIX + key));
    if (stored && !(stored.expires && stored.expires < Date.now())) return stored.result;
  } catch { /* unreadable or blocked storage: just fetch again */ }
  return null;
}

function writeCache(key, result) {
  memory.set(key, result);
  if (memory.size > CACHE_LIMIT) memory.delete(memory.keys().next().value);
  try {
    let index = JSON.parse(localStorage.getItem(CACHE_INDEX)) || [];
    index = index.filter((k) => k !== key);
    index.push(key);
    while (index.length > CACHE_LIMIT) localStorage.removeItem(CACHE_PREFIX + index.shift());
    const expires = result.type === 'none' ? Date.now() + NOT_FOUND_TTL : 0;
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ result, expires }));
    localStorage.setItem(CACHE_INDEX, JSON.stringify(index));
  } catch { /* quota full or storage blocked: the memory cache still works */ }
}

/** Lyrics for a track, cached per track id. Throws on network errors so they aren't cached. */
export async function getLyrics(track, signal) {
  const cached = readCache(track.id);
  if (cached) return cached;
  const result = fromRecord(await lookup(track, signal), track.duration);
  writeCache(track.id, result);
  return result;
}
