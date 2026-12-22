// Spotify Authorization Code with PKCE and currently-playing polling, all in the browser.

const AUTHORIZE = 'https://accounts.spotify.com/authorize';
const TOKEN = 'https://accounts.spotify.com/api/token';
const PLAYING = 'https://api.spotify.com/v1/me/player/currently-playing?additional_types=track,episode';
const SCOPE = 'user-read-currently-playing user-read-playback-state';

const TOKEN_KEY = 'slv:tokens';
const PKCE_KEY = 'slv:pkce';
const POLL_MS = 1500;
const HIDDEN_POLL_MS = 5000;
const MAX_BACKOFF_MS = 60000;

export const redirectUri = () => location.origin + location.pathname;

const base64url = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function challengeFor(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

function readTokens() {
  try {
    return JSON.parse(localStorage.getItem(TOKEN_KEY));
  } catch {
    return null;
  }
}

export const isConnected = () => Boolean(readTokens()?.refresh);

export function logout() {
  localStorage.removeItem(TOKEN_KEY);
}

export async function login(clientId) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Spotify login needs https or a loopback address such as http://127.0.0.1.');
  }
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(64)));
  const state = base64url(crypto.getRandomValues(new Uint8Array(16)));
  sessionStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, state, clientId }));
  location.assign(`${AUTHORIZE}?${new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri(),
    scope: SCOPE,
    state,
    code_challenge_method: 'S256',
    code_challenge: await challengeFor(verifier),
  })}`);
}

async function tokenRequest(params) {
  const res = await fetch(TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error_description || data.error || `Spotify token request failed (${res.status})`);
    error.code = data.error;
    throw error;
  }
  return data;
}

function storeTokens(data, clientId, previousRefresh) {
  const tokens = {
    clientId,
    access: data.access_token,
    refresh: data.refresh_token || previousRefresh,
    expiresAt: Date.now() + (data.expires_in || 3600) * 1000,
  };
  localStorage.setItem(TOKEN_KEY, JSON.stringify(tokens));
  return tokens;
}

/** Finishes a login if the page was opened by Spotify's redirect. Returns true when it just connected. */
export async function handleRedirect() {
  const params = new URLSearchParams(location.search);
  const code = params.get('code');
  const error = params.get('error');
  if (!code && !error) return false;

  let pending = null;
  try {
    pending = JSON.parse(sessionStorage.getItem(PKCE_KEY));
  } catch { /* treated as missing below */ }
  sessionStorage.removeItem(PKCE_KEY);
  history.replaceState(null, '', redirectUri());

  if (!pending || params.get('state') !== pending.state) {
    throw new Error('Login did not match this tab. Press Connect Spotify again.');
  }
  if (error) throw new Error(error === 'access_denied' ? 'Spotify access was declined.' : `Spotify login failed: ${error}`);

  const data = await tokenRequest({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri(),
    client_id: pending.clientId,
    code_verifier: pending.verifier,
  });
  storeTokens(data, pending.clientId);
  return true;
}

let refreshing = null;

async function doRefresh(staleAccess) {
  const tokens = readTokens();
  if (!tokens?.refresh) throw Object.assign(new Error('Not connected'), { code: 'logged_out' });
  // Another tab may have refreshed while we were waiting.
  if (tokens.access !== staleAccess && tokens.expiresAt - Date.now() > 60000) return tokens.access;
  try {
    const data = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh,
      client_id: tokens.clientId,
    });
    // Don't bring a session back if the user disconnected meanwhile.
    if (!readTokens()) throw Object.assign(new Error('Not connected'), { code: 'logged_out' });
    return storeTokens(data, tokens.clientId, tokens.refresh).access;
  } catch (error) {
    if (error.code !== 'invalid_grant' && error.code !== 'invalid_client') throw error;
    const latest = readTokens();
    if (latest && latest.refresh !== tokens.refresh) return latest.access;
    logout();
    throw Object.assign(new Error('Spotify session expired'), { code: 'logged_out' });
  }
}

function refresh(staleAccess) {
  refreshing ||= (navigator.locks
    ? navigator.locks.request('slv-refresh', () => doRefresh(staleAccess))
    : doRefresh(staleAccess)
  ).finally(() => { refreshing = null; });
  return refreshing;
}

async function accessToken() {
  const tokens = readTokens();
  if (tokens?.access && tokens.expiresAt - Date.now() > 60000) return tokens.access;
  return refresh(tokens?.access);
}

/** Reduces Spotify's response to what the visualiser needs. */
export function toPlayback(body) {
  const item = body?.item;
  if (!item) return { kind: body?.currently_playing_type === 'ad' ? 'ad' : 'nothing' };
  const episode = item.type === 'episode';
  const images = (episode ? item.images : item.album?.images) || [];
  const artists = episode ? [item.show?.name] : (item.artists || []).map((a) => a.name);
  return {
    kind: episode ? 'episode' : 'track',
    playing: Boolean(body.is_playing),
    position: (body.progress_ms || 0) / 1000,
    track: {
      id: item.id || item.uri || `${item.name}|${artists[0]}`,
      title: item.name || 'Unknown title',
      artist: artists[0] || 'Unknown artist',
      artists: artists.filter(Boolean).join(', '),
      album: episode ? '' : item.album?.name || '',
      duration: (item.duration_ms || 0) / 1000,
      url: item.external_urls?.spotify || '',
      // Images come largest first; the middle one (~300px) is plenty.
      art: (images[1] || images[0])?.url || '',
    },
  };
}

/**
 * Polls until stop() is called.
 * onPlayback(playback) gets every good answer, onStatus(text) problem messages ('' when fine).
 */
export function startPolling({ onPlayback, onStatus, onLoggedOut }) {
  let stopped = false;
  let timer = 0;
  let backoff = 0;
  let retried401 = false;

  const schedule = (ms) => {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(tick, ms);
  };
  const interval = () => (document.hidden ? HIDDEN_POLL_MS : POLL_MS);
  const grow = () => (backoff = Math.min(MAX_BACKOFF_MS, backoff ? backoff * 2 : 3000));

  async function tick() {
    try {
      const token = await accessToken();
      const sent = performance.now();
      const res = await fetch(PLAYING, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
        signal: AbortSignal.timeout?.(10000),
      });
      if (stopped) return;

      if (res.status === 401) {
        if (retried401) {
          onStatus('Spotify rejected the login. Disconnect and connect again in Settings.');
          return schedule(grow());
        }
        retried401 = true;
        await refresh(token);
        return schedule(0);
      }
      if (res.status === 429) {
        const header = res.headers.get('Retry-After') || '';
        const retryAfter = /^\d+$/.test(header.trim())
          ? Number(header) * 1000
          : Math.max(0, (Date.parse(header) || 0) - Date.now());
        const wait = Math.max(retryAfter || 0, grow());
        onStatus(`Spotify asked to slow down. Trying again in ${Math.round(wait / 1000)} s.`);
        return schedule(wait);
      }
      if (res.status === 403) {
        onStatus('Spotify refused access. Add your account under User Management in your Spotify app. The app owner needs Premium.');
        return schedule(30000);
      }
      if (!res.ok && res.status !== 204) throw new Error(`Spotify answered ${res.status}`);

      const playback = res.status === 204 ? { kind: 'nothing' } : toPlayback(await res.json());
      if (stopped) return;
      const received = performance.now();
      // The position was measured about half a round trip ago.
      if (playback.playing) playback.position += (received - sent) / 2000;
      playback.received = received;
      backoff = 0;
      retried401 = false;
      onStatus('');
      onPlayback(playback);
      schedule(interval());
    } catch (error) {
      if (stopped) return;
      if (error.code === 'logged_out') {
        stopped = true;
        onLoggedOut();
        return;
      }
      onStatus('Can’t reach Spotify. Retrying.');
      schedule(grow());
    }
  }

  const onVisible = () => {
    if (!document.hidden && !backoff) schedule(0);
  };
  document.addEventListener('visibilitychange', onVisible);
  tick();

  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    },
  };
}
