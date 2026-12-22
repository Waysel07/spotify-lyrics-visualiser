import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Clock } from '../js/clock.js';
import { DEMO_LRC, DEMO_TRACK } from '../js/demo.js';
import { buildTimeline, cleanTitle, fromRecord, indexAt, parseLRC, pickRecord } from '../js/lyrics.js';
import { hslToRgb, paletteFromPixels, paletteFromText, presetColors, rgbToHsl } from '../js/palette.js';
import { challengeFor, toPlayback } from '../js/spotify.js';
import { coreOf, estimateWordTimes, pickFocal, punchLines, splitWords, wordWeight } from '../js/words.js';

test('parseLRC handles repeated stamps, offsets, word tags and metadata', () => {
  const entries = parseLRC('[ar:Someone]\n[offset:+500]\n[00:10.50][01:00]red <00:11.00>paper  lamp\n[00:20.000]\nno stamp');
  assert.deepEqual(entries, [
    { time: 10, text: 'red paper lamp' },
    { time: 19.5, text: '' },
    { time: 59.5, text: 'red paper lamp' },
  ]);
});

test('timeline adds gaps for intro, long breaks and outro', () => {
  const items = buildTimeline(parseLRC(DEMO_LRC), DEMO_TRACK.duration);
  assert.deepEqual(items.filter((i) => i.type === 'gap').map((i) => [i.start, i.end]), [
    [0, 5.6], [19.8, 28], [45, 53], [70.6, 80],
  ]);
  for (const item of items) {
    if (item.type === 'line') assert.ok(item.sweepEnd > item.start);
  }
  assert.deepEqual(items.map((i) => i.start), items.map((i) => i.start).sort((a, b) => a - b));
});

test('a long wait without a blank marker becomes a gap, a short one does not', () => {
  const long = buildTimeline(parseLRC('[00:01.00]one\n[00:20.00]two'), 24);
  assert.deepEqual(long.map((i) => i.type), ['line', 'gap', 'line']);
  assert.ok(long[0].sweepEnd < 4);
  const short = buildTimeline(parseLRC('[00:01.00]one\n[00:05.00]two'), 8);
  assert.deepEqual(short.map((i) => i.type), ['line', 'line']);
});

test('indexAt', () => {
  const t = [{ start: 2 }, { start: 5 }, { start: 9 }];
  assert.equal(indexAt(t, 0), -1);
  assert.equal(indexAt(t, 2), 0);
  assert.equal(indexAt(t, 8.9), 1);
  assert.equal(indexAt(t, 100), 2);
});

test('LRCLIB records: synced, wrong cut, plain, instrumental, none', () => {
  const synced = { syncedLyrics: '[00:01.00]one', duration: 100 };
  assert.equal(fromRecord(synced, 101).type, 'synced');
  assert.deepEqual(fromRecord(synced, 160), { type: 'plain', lines: ['one'] });
  assert.equal(fromRecord({ plainLyrics: 'a\nb' }, 100).type, 'plain');
  assert.equal(fromRecord({ instrumental: true }, 100).type, 'instrumental');
  assert.equal(fromRecord(null, 100).type, 'none');
  const best = pickRecord([
    { id: 1, plainLyrics: 'x', duration: 100 },
    { id: 2, syncedLyrics: 'x', duration: 160 },
    { id: 3, syncedLyrics: 'x', duration: 101 },
  ], 100);
  assert.equal(best.id, 3);
});

test('cleanTitle strips release suffixes only', () => {
  assert.equal(cleanTitle('Paper Lamp - Remastered 2011'), 'Paper Lamp');
  assert.equal(cleanTitle('Paper Lamp (feat. Someone)'), 'Paper Lamp');
  assert.equal(cleanTitle('Paper - Lamp'), 'Paper - Lamp');
});

test('clock interpolates, eases small drift and snaps on seek or pause', () => {
  const clock = new Clock();
  clock.reset(10, true, 100, 0);
  assert.equal(clock.time(1000), 11);
  clock.sync(11.2, true, 1000);
  assert.ok(clock.time(1000) > 11 && clock.time(1000) < 11.2);
  clock.sync(50, true, 2000);
  assert.equal(clock.time(2000), 50);
  clock.sync(50.1, false, 3000);
  assert.equal(clock.time(9000), 50.1);
  clock.seek(500, 9000);
  assert.equal(clock.time(9000), 100);
});

test('palettes are five valid colours', () => {
  const pixels = new Uint8ClampedArray(400 * 4);
  for (let i = 0; i < 400; i++) pixels.set(i < 300 ? [200, 30, 40, 255] : [20, 60, 190, 255], i * 4);
  const art = paletteFromPixels(pixels);
  const grey = paletteFromPixels(new Uint8ClampedArray([90, 90, 90, 255]));
  for (const palette of [art, grey, paletteFromText('a song')]) {
    assert.equal(palette.length, 5);
    for (const c of palette) assert.ok(c.length === 3 && c.every((v) => v >= 0 && v <= 255));
  }
  assert.ok(art[0][0] > art[0][2], 'dominant red stays first');
  assert.deepEqual(hslToRgb(rgbToHsl([10, 200, 120])), [10, 200, 120]);
});

test('PKCE challenge matches the RFC 7636 example', async () => {
  assert.equal(await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('toPlayback reduces Spotify responses', () => {
  assert.equal(toPlayback({ currently_playing_type: 'ad', item: null }).kind, 'ad');
  assert.equal(toPlayback({ item: null }).kind, 'nothing');
  const p = toPlayback({
    is_playing: true,
    progress_ms: 1500,
    item: {
      type: 'track', id: 'x', name: 'N', duration_ms: 2000,
      artists: [{ name: 'A' }, { name: 'B' }],
      album: { name: 'L', images: [{ url: 'big' }, { url: 'mid' }] },
    },
  });
  assert.equal(p.position, 1.5);
  assert.deepEqual([p.track.artist, p.track.artists, p.track.art], ['A', 'A, B', 'mid']);
});

const close = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

test('word times start on the line, stay in order and keep a tail free', () => {
  const words = splitWords('Neon on the water and the night is wide awake');
  const times = estimateWordTimes(words, 10, 14.8);
  assert.equal(times.length, 10);
  assert.equal(times[0].start, 10);
  times.forEach((t, i) => {
    assert.ok(t.end > t.start);
    if (i) assert.ok(close(t.start, times[i - 1].end), 'each word starts where the last one ends');
  });
  // usable = min(4.8 * .82, max(.9, 10 * .38)) = 3.8 s
  assert.ok(close(times.at(-1).end, 13.8));
  assert.ok(times.at(-1).end <= 10 + 4.8 * 0.82 + 1e-9);
});

test('word times: a short line before a long pause settles early, a tiny line still gets 82 %', () => {
  const held = estimateWordTimes(['hold', 'on'], 0, 20);
  assert.ok(close(held.at(-1).end, 0.9), 'two words get the 0.9 s floor, not 16 s');
  const tiny = estimateWordTimes(['run', 'run', 'run'], 5, 5.5);
  assert.ok(close(tiny.at(-1).end, 5 + 0.5 * 0.82));
  assert.deepEqual(estimateWordTimes([], 0, 4), []);
});

test('word times weigh vowels and length, and breathe after punctuation', () => {
  assert.ok(wordWeight('underneath') > wordWeight('bay'));
  assert.ok(close(wordWeight('light,') - wordWeight('light'), 1.5));
  assert.ok(wordWeight('—') >= 1, 'every word gets some time');
  // Equal words split evenly; a comma pushes the next word later.
  const even = estimateWordTimes(['la', 'la', 'la', 'la'], 0, 10);
  assert.ok(close(even[2].start - even[1].start, even[1].start - even[0].start));
  const plain = estimateWordTimes(['hold', 'the', 'light', 'hold', 'the', 'light'], 0, 10);
  const comma = estimateWordTimes(['hold', 'the', 'light,', 'hold', 'the', 'light'], 0, 10);
  const gap = (t) => t[3].start - t[2].start;
  assert.ok(gap(comma) > gap(plain));
});

test('focal word: longest content word, last word bonus, never a stopword', () => {
  const focal = (text) => {
    const words = splitWords(text);
    const i = pickFocal(words);
    return i < 0 ? null : coreOf(words[i]);
  };
  assert.equal(focal('I can hear the static humming underneath the bay'), 'underneath');
  assert.equal(focal('Neon on the water and the night is wide awake'), 'awake');
  assert.equal(focal('Hold the light, hold the light'), 'light');
  assert.equal(pickFocal(splitWords('Hold the light, hold the light')), 5, 'ties go to the later word');
  assert.equal(focal('and I was in it with you'), null);
  assert.equal(focal('oh oh oh yeah'), null);
  assert.equal(focal('stay!'), 'stay');
  assert.equal(focal('Don’t you ever leave'), 'leave', 'curly apostrophes count as stopwords too');
  assert.equal(focal('falling home'), 'falling');
  assert.equal(focal('falling home!'), 'home', 'an exclamation lifts a word');
  assert.equal(pickFocal(['夜空に光る星']), -1, 'no focal word in scripts without spaces');
});

test('punch lines: after breaks and at the start of a repeated block only', () => {
  const line = (start, text) => ({ type: 'line', start, sweepEnd: start + 3, text });
  const timeline = [
    { type: 'gap', start: 0, end: 6 },
    line(6, 'first verse line'),
    line(9.2, 'second verse line'),
    line(12.4, 'Hold the light'),
    line(15.6, 'let it burn'),
    { type: 'gap', start: 19, end: 26 },
    line(26, 'another verse'),
    line(29.2, 'hold the light!'),
    line(32.4, 'Let it burn'),
    line(35.6, 'last one'),
  ];
  assert.deepEqual([...punchLines(timeline)].sort((a, b) => a - b), [1, 6, 7]);
  const late = [line(0, 'one'), line(8, 'two')];
  assert.deepEqual([...punchLines(late)], [0, 1], 'a long silence without a gap item counts as a break');
});

test('preset colours stay readable', () => {
  for (const palette of [paletteFromText('x'), [[90, 90, 90], [10, 10, 10], [250, 250, 250], [0, 0, 0], [128, 0, 0]]]) {
    const { accent, mesh, tint } = presetColors(palette);
    const [, , accentL] = rgbToHsl(accent);
    assert.ok(accentL > 0.55, 'accent is light enough on black');
    assert.equal(mesh.length, 4);
    for (const c of mesh) assert.ok(rgbToHsl(c)[2] <= 0.45, 'mesh stays dark under white text');
    assert.ok(rgbToHsl(tint)[2] < 0.15);
  }
});
