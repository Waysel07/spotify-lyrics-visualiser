import { Background } from './background.js';
import { Clock } from './clock.js';
import { DEMO_LRC, DEMO_TRACK, coverFor } from './demo.js';
import { buildTimeline, fromRecord, getLyrics, parseLRC, searchSongs } from './lyrics.js';
import { DEFAULT_PALETTE, paletteFromText, paletteFromUrl, presetColors } from './palette.js';
import * as spotify from './spotify.js';
import { PRESETS, Stage } from './stage.js';

const $ = (selector) => document.querySelector(selector);
const SETTINGS_KEY = 'slv:settings';
const CLIENT_ID_KEY = 'slv:client-id';
const IDLE_MS = 3000;

const PRESET_NAMES = { editorial: 'editorial grain', glass: 'album glass', kinetic: 'kinetic black' };

// The Client ID comes from config.js (optional, not committed) or, without one, from the field in Settings.
const config = await import('../config.js').catch(() => null);
const configClientId = String(config?.SPOTIFY_CLIENT_ID || '').trim();
let typedClientId = '';
try {
  typedClientId = localStorage.getItem(CLIENT_ID_KEY) || '';
} catch { /* blocked storage: the field starts empty */ }
const clientId = () => configClientId || typedClientId.trim();

const settings = { offset: 0, demo: false, preset: 'editorial' };
try {
  const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
  for (const key of Object.keys(settings)) if (key in stored) settings[key] = stored[key];
} catch { /* start with defaults */ }
if (!PRESETS.includes(settings.preset)) settings.preset = 'editorial';
const save = () => {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch { /* private mode: settings last for this visit */ }
};

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const background = new Background($('#backdrop'), $('#grain'), { reducedMotion });
const clock = new Clock();
const stage = new Stage($('#stage'), {
  reducedMotion,
  onLine(text) {
    $('#announcer').textContent = text;
  },
});

let demo = false;
let track = null;
let poller = null;
let lyricsRequest = null;
let demoSong = null; // {track, lyrics, palette} of the song the demo clock plays

/* ------------------------------------------------------------------ palette */

let current = DEFAULT_PALETTE.map((c) => [...c]);
let target = DEFAULT_PALETTE;
let written = null;
let writtenAt = 0;
let paletteGeneration = 0;

function stepPalette(dt, now) {
  const k = 1 - Math.exp(-dt * 2.4);
  let moving = false;
  current.forEach((c, i) => c.forEach((v, j) => {
    const next = Math.abs(target[i][j] - v) < 0.6 ? target[i][j] : v + (target[i][j] - v) * k;
    if (next !== v) moving = true;
    c[j] = next;
  }));
  // Writing the CSS variables repaints the accent word and the mesh, so do it at most ~15 times a second.
  const settled = !moving && written !== String(current);
  if (!settled && (!moving || now - writtenAt < 66)) return;
  written = String(current);
  writtenAt = now;
  const { accent, mesh, tint } = presetColors(current.map((c) => c.map(Math.round)));
  const root = document.documentElement.style;
  const css = (c) => `rgb(${c.join(' ')})`;
  root.setProperty('--accent', css(accent));
  root.setProperty('--tint', css(tint));
  mesh.forEach((c, i) => root.setProperty(`--m${i + 1}`, css(c)));
}

/* ------------------------------------------------------------------ presets */

let presetNoteTimer = 0;

function applyPreset(name, announce = false) {
  if (!PRESETS.includes(name)) return;
  settings.preset = name;
  document.body.dataset.preset = name;
  stage.setPreset(name);
  for (const input of document.querySelectorAll('input[name="preset"]')) input.checked = input.value === name;
  save();
  if (announce) {
    setNote(PRESET_NAMES[name]);
    clearTimeout(presetNoteTimer);
    presetNoteTimer = setTimeout(() => note === PRESET_NAMES[name] && setNote(''), 1600);
  }
}

/* ------------------------------------------------------------------ HUD */

const hud = $('#hud');
const hudArt = $('#hud-art');
const hudFill = $('#hud-fill');
let shownSecond = -1;
let shownFill = -1;
let shownId = null;
// A cover that fails to load is treated like no cover, so no broken-image box shows.
hudArt.addEventListener('error', () => hudArt.removeAttribute('src'));

const formatTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function showTrack(next, art) {
  hud.hidden = !next;
  background.setArt((next && art) || null);
  const changed = Boolean(next) && next.id !== shownId;
  shownId = next?.id ?? null;
  if (!next) return;
  // Kinetic's song card is always in view, so a new song fades in instead of snapping.
  if (changed && settings.preset === 'kinetic' && !reducedMotion.matches) {
    hud.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 450, easing: 'ease-out' });
  }
  const title = $('#hud-title');
  title.textContent = next.title;
  title.title = next.title;
  if (next.url?.startsWith('https://open.spotify.com/')) title.href = next.url;
  else title.removeAttribute('href');
  $('#hud-artist').textContent = next.artists || next.artist;
  $('#hud-end').textContent = formatTime(next.duration);
  if (art) hudArt.src = art;
  else hudArt.removeAttribute('src');
  hudArt.alt = art ? `Cover of ${next.album || next.title}` : '';
  shownSecond = shownFill = -1;
}

function updateProgress(position) {
  if (!track) return;
  const fill = track.duration ? Math.round((position / track.duration) * 1000) / 1000 : 0;
  if (fill !== shownFill) {
    shownFill = fill;
    hudFill.style.transform = `scaleX(${fill})`;
  }
  const second = Math.floor(position);
  if (second !== shownSecond) {
    shownSecond = second;
    $('#hud-now').textContent = formatTime(position);
    $('#hud-progress').setAttribute('aria-valuenow', String(Math.round(fill * 100)));
  }
}

function updateTransport() {
  const button = $('#hud-play');
  button.hidden = !demo;
  button.textContent = clock.playing ? 'pause' : 'play';
  $('#hud-progress').classList.toggle('seekable', demo);
}

/* ------------------------------------------------------------------ lyrics */

function showLyrics(lyrics, forTrack) {
  if (lyrics.type === 'synced') {
    stage.showSynced(buildTimeline(lyrics.entries, forTrack.duration));
  } else if (lyrics.type === 'plain') {
    stage.showPlain(lyrics.lines, forTrack.duration);
    setNote('These lyrics have no timestamps, so they scroll slowly.');
    return;
  } else if (lyrics.type === 'instrumental') {
    stage.showMessage('Instrumental', 'No words in this one.');
  } else {
    stage.showMessage('No lyrics found', `LRCLIB has nothing for “${forTrack.title}” yet.`);
  }
  setNote('');
}

async function loadLyrics(forTrack) {
  lyricsRequest?.abort();
  const request = (lyricsRequest = new AbortController());
  setNote('');
  stage.showMessage(forTrack.title, 'Looking for lyrics…');
  for (let attempt = 0; ; attempt++) {
    try {
      const lyrics = await getLyrics(forTrack, request.signal);
      if (!request.signal.aborted) showLyrics(lyrics, forTrack);
      return;
    } catch {
      if (request.signal.aborted) return;
      stage.showMessage(forTrack.title, 'Couldn’t reach LRCLIB. Trying again shortly.');
      await new Promise((resolve) => setTimeout(resolve, Math.min(60000, 4000 * 2 ** attempt)));
      if (request.signal.aborted) return;
    }
  }
}

async function paletteFor(forTrack) {
  const generation = ++paletteGeneration;
  const palette = forTrack.art ? await paletteFromUrl(forTrack.art) : null;
  if (generation === paletteGeneration) target = palette || paletteFromText(forTrack.id);
}

/* ------------------------------------------------------------------ demo */

function builtinSong() {
  return {
    track: { ...DEMO_TRACK },
    lyrics: { type: 'synced', entries: parseLRC(DEMO_LRC) },
    palette: DEFAULT_PALETTE,
  };
}

function playDemoSong(song, from = 0) {
  demoSong = song;
  lyricsRequest?.abort();
  paletteGeneration++;
  track = song.track;
  target = song.palette;
  clock.reset(from, true, track.duration);
  showTrack(track, coverFor(song.palette));
  showLyrics(song.lyrics, track);
  updateTransport();
}

/* ------------------------------------------------------------------ spotify */

// A problem (Spotify trouble) stays on screen; a note fades out with the other controls.
let problem = '';
let note = '';

function renderStatus() {
  const status = $('#status');
  const text = problem || note;
  if (status.textContent !== text) status.textContent = text;
  status.classList.toggle('sticky', Boolean(problem));
}

function setProblem(text) {
  problem = text;
  renderStatus();
}

function setNote(text) {
  note = text;
  renderStatus();
}

function showIdle(title, detail, action) {
  track = null;
  lyricsRequest?.abort();
  paletteGeneration++;
  target = DEFAULT_PALETTE;
  clock.reset();
  setNote('');
  showTrack(null);
  if (stage.idleTitle !== title || stage.mode !== 'message') {
    stage.showMessage(title, detail, action);
    stage.idleTitle = title;
  }
  updateTransport();
}

function onPlayback(playback) {
  if (demo) return;
  if (playback.kind !== 'track') {
    const messages = {
      nothing: ['Nothing playing', 'Press play in Spotify on any device.'],
      ad: ['Ad break', 'Lyrics come back with the music.'],
      episode: ['Podcast playing', 'There are no lyrics for this one.'],
    };
    showIdle(...messages[playback.kind]);
    return;
  }
  const next = playback.track;
  if (next.id !== track?.id) {
    track = next;
    clock.reset(playback.position, playback.playing, next.duration, playback.received);
    showTrack(next, next.art);
    paletteFor(next);
    loadLyrics(next);
  } else {
    clock.sync(playback.position, playback.playing, playback.received);
  }
}

function stopPolling() {
  poller?.stop();
  poller = null;
}

function startSpotify() {
  stopPolling();
  if (!spotify.isConnected()) {
    showIdle('Connect Spotify', 'Or press D for the demo song.', {
      label: 'connect',
      run: connect,
    });
    return;
  }
  showIdle('Connecting…', 'Asking Spotify what’s playing.');
  poller = spotify.startPolling({
    onPlayback,
    onStatus: setProblem,
    onLoggedOut() {
      renderConnection();
      startSpotify();
      setProblem('Your Spotify session ended. Connect again in Settings.');
    },
  });
}

function setDemo(on, song) {
  demo = on;
  $('#btn-demo').setAttribute('aria-pressed', String(on));
  setProblem('');
  if (on) {
    stopPolling();
    playDemoSong(song || demoSong || builtinSong(), song || demoSong ? 0 : 2.5);
  } else {
    track = null;
    startSpotify();
  }
}

function toggleDemo() {
  setDemo(!demo);
  settings.demo = demo;
  save();
}

/* ------------------------------------------------------------------ settings */

const settingsDialog = $('#settings');
const searchDialog = $('#search');

function renderConnection() {
  const connected = spotify.isConnected();
  const missing = clientId() ? '' : ' A Spotify Client ID is needed.';
  $('#conn-state').textContent = connected ? 'Connected.' : `Not connected.${missing}`;
  $('#btn-connect').textContent = connected ? 'reconnect' : 'connect spotify';
  $('#btn-disconnect').hidden = !connected;
}

function openSettings() {
  if (searchDialog.open) searchDialog.close();
  if (!settingsDialog.open) settingsDialog.showModal();
  wake();
}

function setOffset(value) {
  settings.offset = Math.round(Math.max(-2, Math.min(2, Number(value) || 0)) * 100) / 100;
  $('#offset').value = String(settings.offset);
  const sign = settings.offset > 0 ? '+' : '';
  $('#offset-value').textContent = `${sign}${settings.offset.toFixed(2)} s`;
  save();
}

async function connect() {
  // Spotify only accepts the loopback IP, so a localhost tab has to move first.
  if (location.hostname === 'localhost') {
    location.assign(location.href.replace('//localhost', '//127.0.0.1'));
    return;
  }
  if (!clientId()) {
    openSettings();
    $('#client-id').focus();
    return;
  }
  // Come back to Spotify mode after the redirect.
  settings.demo = false;
  save();
  try {
    await spotify.login(clientId());
  } catch (error) {
    $('#conn-state').textContent = error.message;
    openSettings();
  }
}

setOffset(settings.offset);
renderConnection();

$('#client-id-field').hidden = Boolean(configClientId);
$('#client-id').value = typedClientId;
// Spotify accepts the loopback IP but not the name localhost.
$('#redirect-uri').textContent = spotify.redirectUri().replace('//localhost', '//127.0.0.1');
$('#client-id').addEventListener('input', (e) => {
  typedClientId = e.target.value;
  try {
    localStorage.setItem(CLIENT_ID_KEY, typedClientId.trim());
  } catch { /* private mode: the ID lasts for this visit */ }
  renderConnection();
});

$('#btn-connect').addEventListener('click', connect);
for (const input of document.querySelectorAll('input[name="preset"]')) {
  input.addEventListener('change', () => applyPreset(input.value));
}

$('#btn-disconnect').addEventListener('click', () => {
  spotify.logout();
  renderConnection();
  if (!demo) startSpotify();
});

$('#offset').addEventListener('input', (e) => setOffset(e.target.value));
$('#btn-offset-reset').addEventListener('click', () => setOffset(0));

/* ------------------------------------------------------------------ search */

let searchRequest = null;

function openSearch() {
  if (settingsDialog.open) settingsDialog.close();
  if (!searchDialog.open) searchDialog.showModal();
  $('#search-q').focus();
  wake();
}

function playRecord(record) {
  const id = `lrclib:${record.id}`;
  const lyrics = fromRecord(record, record.duration);
  const lastStamp = lyrics.type === 'synced' ? lyrics.entries.at(-1).time + 8 : 0;
  const song = {
    track: {
      id,
      title: record.trackName || 'Unknown title',
      artist: record.artistName || 'Unknown artist',
      album: record.albumName || '',
      duration: record.duration || lastStamp || 180,
      url: '',
    },
    lyrics,
    palette: paletteFromText(`${record.artistName} ${record.trackName}`),
  };
  searchDialog.close();
  setDemo(true, song);
  settings.demo = true;
  save();
}

$('#search-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const query = $('#search-q').value.trim();
  if (!query) return;
  searchRequest?.abort();
  const request = (searchRequest = new AbortController());
  const status = $('#search-status');
  const list = $('#search-results');
  status.textContent = 'Searching…';
  list.replaceChildren();
  try {
    const records = await searchSongs(query, request.signal);
    if (request.signal.aborted) return;
    status.textContent = records.length ? '' : 'Nothing found. Try the title plus the artist.';
    list.replaceChildren(...records.slice(0, 20).map((record) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      const title = document.createElement('strong');
      const detail = document.createElement('span');
      button.type = 'button';
      title.textContent = record.trackName;
      const kind = record.syncedLyrics ? 'synced' : record.plainLyrics ? 'text only' : record.instrumental ? 'instrumental' : 'no lyrics';
      detail.textContent = `${record.artistName}, ${formatTime(record.duration || 0)}, ${kind}`;
      button.append(title, detail);
      button.addEventListener('click', () => playRecord(record));
      item.append(button);
      return item;
    }));
  } catch {
    if (!request.signal.aborted) status.textContent = 'Couldn’t reach LRCLIB. Check your connection and search again.';
  }
});

$('#btn-builtin').addEventListener('click', () => {
  searchDialog.close();
  setDemo(true, builtinSong());
  settings.demo = true;
  save();
});

/* ------------------------------------------------------------------ controls */

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => setNote('This browser blocked fullscreen.'));
}

function togglePlay() {
  if (!demo || !track) return;
  clock.setPlaying(!clock.playing);
  updateTransport();
}

function skip(seconds) {
  if (demo && track) clock.seek(clock.time() + seconds);
}

$('#btn-demo').addEventListener('click', toggleDemo);
$('#btn-search').addEventListener('click', openSearch);
$('#btn-full').addEventListener('click', toggleFullscreen);
$('#btn-settings').addEventListener('click', openSettings);
$('#hud-play').addEventListener('click', togglePlay);
$('#hud-progress').addEventListener('click', (e) => {
  if (!demo || !track) return;
  const box = e.currentTarget.getBoundingClientRect();
  clock.seek(((e.clientX - box.left) / box.width) * track.duration);
});
document.addEventListener('fullscreenchange', () => {
  $('#btn-full').textContent = document.fullscreenElement ? 'exit fullscreen' : 'fullscreen';
});

for (const dialog of [settingsDialog, searchDialog]) {
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog) return;
    // Clicks on the backdrop land on the dialog element, outside its box.
    if (e.clientX < dialog.getBoundingClientRect().left) dialog.close();
  });
  dialog.addEventListener('close', () => {
    // Focus left on a control inside the closed panel would swallow the shortcut keys.
    if (dialog.contains(document.activeElement)) document.activeElement.blur();
    wake();
  });
}

document.addEventListener('keydown', (e) => {
  wake();
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input[type="search"], input[type="text"], textarea')) return;
  const key = e.key.toLowerCase();
  if (settingsDialog.open || searchDialog.open) {
    if (key === 's' && settingsDialog.open) settingsDialog.close();
    return;
  }
  if (key === 'f') toggleFullscreen();
  else if (key === 's') openSettings();
  else if (key === 'd') toggleDemo();
  else if (key === '/') openSearch();
  else if (key === '1' || key === '2' || key === '3') applyPreset(PRESETS[Number(key) - 1], true);
  else if (key === '-') setOffset(settings.offset - 0.1);
  else if (key === '+' || key === '=') setOffset(settings.offset + 0.1);
  else if (key === ' ' && !e.target.matches('button, a')) togglePlay();
  else if (key === 'arrowleft') skip(-5);
  else if (key === 'arrowright') skip(5);
  else return;
  e.preventDefault();
});

/* ------------------------------------------------------------------ idle */

let idleTimer = 0;

function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    // Keep the controls while a panel is open or someone is tabbing through them.
    if (settingsDialog.open || searchDialog.open || document.querySelector('.chrome :focus-visible')) return wake();
    document.body.classList.add('idle');
  }, IDLE_MS);
}
for (const type of ['pointermove', 'pointerdown', 'wheel']) addEventListener(type, wake, { passive: true });
// A mouse click leaves focus on the button, which would turn Space into "press it again".
document.addEventListener('pointerup', (e) => e.target.closest('.toolbar button, #hud-play')?.blur());

applyPreset(settings.preset);

/* ------------------------------------------------------------------ loop */

let lastFrame = performance.now();
let endedAt = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  stepPalette(dt, now);
  background.frame(now);
  if (!track) return;

  const position = clock.time();
  updateProgress(position);
  stage.update(position + settings.offset);

  // The demo song starts over a moment after it ends.
  if (demo && clock.playing && track.duration && position >= track.duration) {
    endedAt ||= now;
    if (now - endedAt > 1500) {
      endedAt = 0;
      clock.seek(0);
    }
  } else {
    endedAt = 0;
  }
}

async function start() {
  let justConnected = false;
  let loginError = '';
  try {
    justConnected = await spotify.handleRedirect();
  } catch (error) {
    loginError = error.message;
  }
  renderConnection();
  if (justConnected) settings.demo = false;
  save();
  // Without a Spotify login the demo is the first thing to see, unless a login just failed.
  setDemo(!loginError && (settings.demo || !spotify.isConnected()));
  if (loginError) {
    setProblem(loginError);
    $('#conn-state').textContent = loginError;
    openSettings();
  }
  wake();
  requestAnimationFrame(frame);
}

start();
