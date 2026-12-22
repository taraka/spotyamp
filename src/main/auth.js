// Spotify sign-in: Authorization Code + PKCE through a loopback redirect.
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';

export const REDIRECT_PORT = 43857;
export const REDIRECT_URI = `http://127.0.0.1:${REDIRECT_PORT}/callback`;
const AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const LOGIN_TIMEOUT_MS = 5 * 60_000;
const SCOPES = [
  // Required by the built-in player.
  'streaming',
  'user-read-email',
  'user-read-private',
  'playlist-read-private',
  'playlist-read-collaborative',
  'playlist-modify-private',
  'playlist-modify-public',
  'user-library-read',
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
].join(' ');

export class Auth {
  #access = null; // { token, expiresAt }
  #refreshing = null;
  #cancelLogin = null;

  // `store` provides clientId, refreshToken and scope as plain read/write properties.
  constructor({ store, openExternal, fetch = globalThis.fetch }) {
    this.store = store;
    this.openExternal = openExternal;
    this.fetch = fetch;
  }

  get loggedIn() {
    return Boolean(this.store.clientId && this.store.refreshToken);
  }

  // Sign-ins made by an earlier version may lack newer permissions.
  #granted(scope) {
    return this.loggedIn && (this.store.scope ?? '').split(' ').includes(scope);
  }

  get canStream() { return this.#granted('streaming'); }
  get canReadLibrary() { return this.#granted('user-library-read'); }
  get canEditPlaylists() { return this.#granted('playlist-modify-private'); }

  async login(clientId) {
    this.#cancelLogin?.();
    const verifier = randomBytes(48).toString('base64url');
    const state = randomBytes(16).toString('base64url');
    const code = await this.#awaitRedirect(state, () => {
      const url = new URL(AUTHORIZE_URL);
      url.search = new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: REDIRECT_URI,
        scope: SCOPES,
        state,
        code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      });
      return this.openExternal(url.href);
    });
    const tokens = await this.#requestToken({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      client_id: clientId,
      code_verifier: verifier,
    });
    this.store.clientId = clientId;
    this.#accept(tokens);
  }

  logout() {
    this.#access = null;
    this.store.refreshToken = null;
  }

  async getAccessToken({ force = false } = {}) {
    if (!force && this.#access && Date.now() < this.#access.expiresAt - 60_000) {
      return this.#access.token;
    }
    if (!this.loggedIn) throw new Error('Not signed in to Spotify');
    // Refresh tokens rotate, so two refreshes must never run at once.
    this.#refreshing ??= this.#refresh().finally(() => { this.#refreshing = null; });
    return this.#refreshing;
  }

  async #refresh() {
    try {
      this.#accept(await this.#requestToken({
        grant_type: 'refresh_token',
        refresh_token: this.store.refreshToken,
        client_id: this.store.clientId,
      }));
    } catch (err) {
      if (err.code === 'invalid_grant') {
        this.logout();
        throw new Error('Spotify session expired - please sign in again');
      }
      throw err;
    }
    return this.#access.token;
  }

  #accept(tokens) {
    this.#access = {
      token: tokens.access_token,
      expiresAt: Date.now() + tokens.expires_in * 1000,
    };
    if (tokens.scope) this.store.scope = tokens.scope;
    if (tokens.refresh_token) this.store.refreshToken = tokens.refresh_token;
  }

  async #requestToken(params) {
    const res = await this.fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(body.error_description || `Spotify sign-in failed (${res.status})`);
      err.code = body.error;
      throw err;
    }
    return body;
  }

  #awaitRedirect(state, onListening) {
    return new Promise((resolve, reject) => {
      const finish = (settle, value) => {
        clearTimeout(timer);
        this.#cancelLogin = null;
        server.close();
        settle(value);
      };
      const server = http.createServer((req, res) => {
        const url = new URL(req.url, REDIRECT_URI);
        // Ignore anything that isn't the answer to the request we made.
        if (url.pathname !== '/callback' || url.searchParams.get('state') !== state) {
          res.writeHead(404).end();
          return;
        }
        const code = url.searchParams.get('code');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
        res.end(`<body style="font:16px monospace;background:#1d1d2e;color:#0f0;padding:3em">${
          code ? 'Signed in. You can close this tab and go back to Spotyamp.'
            : 'Sign-in was cancelled. You can close this tab.'}</body>`);
        if (code) finish(resolve, code);
        else finish(reject, new Error('Spotify sign-in was cancelled'));
      });
      const timer = setTimeout(
        () => finish(reject, new Error('Spotify sign-in timed out')), LOGIN_TIMEOUT_MS);
      this.#cancelLogin = () => finish(reject, new Error('Sign-in restarted'));
      server.on('error', (err) => finish(reject, err.code === 'EADDRINUSE'
        ? new Error(`Port ${REDIRECT_PORT} is in use by another program`) : err));
      server.listen(REDIRECT_PORT, '127.0.0.1', () => {
        Promise.resolve(onListening()).catch((err) => finish(reject, err));
      });
    });
  }
}
