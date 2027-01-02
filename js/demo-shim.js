/* AUS Tracker — hosted backend connector + optional embedded demo (GitHub Pages).
 *
 * Fresh visitors land on the hosted tracker's sign-in screen using their own
 * empty visitor workspace: no saved accounts, history, auth issues or
 * scheduler state from anyone else. The embedded sample demo only appears when
 * explicitly requested (TRY DEMO uses the hosted /api/demo endpoint, or
 * ?connect=1 -> "Use read-only demo" for local offline previews). A device
 * that previously saved live credentials resumes live directly.
 * Append ?connect=1 to open the connector panel explicitly (live mode forwards
 * /api/* cross-origin with optional HTTP Basic credentials stored only in
 * that browser's localStorage).
 */
(function () {
  'use strict';

  const demo = window.__AUS_STATIC_DEMO__ || null;
  const API_BACKEND = String((window.__AUS_API_BACKEND__ || {}).base || '')
    .trim()
    .replace(/\/+$/, '');
  const KEYS = {
    mode: 'aus-connector-mode',
    base: 'aus-connector-base',
    customBase: 'aus-connector-custom-base',
    pass: 'aus-connector-basic',
  };
  // Older Pages builds baked these URLs in as the default backend. A device
  // that signed in then has one saved in localStorage; once the baked default
  // changes, honoring that stale value would keep sending the device to an old
  // or sleeping deployment and fail with BACKEND_UNREACHABLE.
  const LEGACY_DEFAULT_BASES = new Set([
    'https://aus-attendance-tracker.onrender.com',
    'https://aus-attendance-tracker-production.up.railway.app',
    'https://app-30e-10000.ny1.zerops.app',
  ]);
  const DEMO_ONLY = API_BACKEND
    ? 'This embedded demo is read-only. Sign in with your ECAP credentials to use the hosted tracker.'
    : 'This preview is read-only. Append ?connect=1 to configure a hosted tracker backend.';
  // Signing in or refreshing from the embedded demo is a live request: forward
  // it to the hosted backend and switch the device to live mode. Fresh visitors
  // land on the live sign-in screen (empty workspace) when a backend is baked,
  // never on the sample data; a demo-only preview has no backend to call.
  const LIVE_AUTH_PATHS = new Set(['/api/sync', '/api/refresh']);

  function readStore(key) {
    try {
      return localStorage.getItem(key) || '';
    } catch (_) {
      return '';
    }
  }
  function writeStore(key, value) {
    try {
      if (value == null || value === '') localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch (_) {}
  }

  function normalizeBase(value) {
    const raw = String(value || '').trim().replace(/\/+$/, '');
    if (!raw) return '';
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      return parsed.origin + parsed.pathname.replace(/\/+$/, '');
    } catch (_) {
      return '';
    }
  }

  const CONNECT_REQUESTED = (() => {
    try {
      const params = new URLSearchParams(location.search);
      return params.get('connect') === '1' || params.get('connect') === 'true' || location.hash === '#connect';
    } catch (_) {
      return false;
    }
  })();

  const BAKED_BACKEND = normalizeBase(API_BACKEND);

  function initialBackend() {
    const savedCustom = normalizeBase(readStore(KEYS.customBase));
    if (savedCustom) {
      if (BAKED_BACKEND && savedCustom === BAKED_BACKEND) {
        writeStore(KEYS.customBase, '');
        return BAKED_BACKEND;
      }
      // Older builds sometimes migrated a previous baked default (Render,
      // Railway) into the custom key. It was never a deliberate connector URL;
      // drop it and any old tracker password, and use the current baked host.
      if (BAKED_BACKEND && LEGACY_DEFAULT_BASES.has(savedCustom)) {
        writeStore(KEYS.customBase, '');
        writeStore(KEYS.base, BAKED_BACKEND);
        writeStore(KEYS.pass, '');
        return BAKED_BACKEND;
      }
      return savedCustom;
    }
    const legacy = normalizeBase(readStore(KEYS.base));
    if (!legacy || legacy === BAKED_BACKEND) return BAKED_BACKEND || legacy;
    // A URL saved by an older build is either a previous baked default or a
    // deliberate custom connector URL. Drop previous defaults in favor of the
    // current build; keep a custom URL and migrate it to its own key so future
    // baked-default changes leave it alone.
    if (BAKED_BACKEND && LEGACY_DEFAULT_BASES.has(legacy)) {
      writeStore(KEYS.base, BAKED_BACKEND);
      return BAKED_BACKEND;
    }
    if (BAKED_BACKEND) writeStore(KEYS.customBase, legacy);
    return legacy;
  }

  // An owner link (#owner=...) or a device that already stored the owner
  // token resumes live directly, so the owner's saved accounts stay reachable
  // without ever exposing them to visitors who only have the shared URL.
  const OWNER_DEVICE = (() => {
    try {
      if (/^#owner=[A-Za-z0-9_-]{16,256}/.test(String(location.hash || ''))) return true;
    } catch (_) {}
    return Boolean(readStore('aus-owner-token'));
  })();

  const savedMode = readStore(KEYS.mode);
  const state = {
    // Fresh visitors use the hosted tracker (sign-in screen with an empty
    // private workspace) whenever a backend is baked. The embedded sample demo
    // is opt-in only: ?connect=1 -> "Use read-only demo" saves mode=demo. An
    // owner link or a device that already saved live mode always resumes live.
    mode:
      savedMode === 'live' || OWNER_DEVICE || (savedMode !== 'demo' && Boolean(API_BACKEND))
        ? 'live'
        : 'demo',
    base: initialBackend(),
    password: readStore(KEYS.pass) || '',
    authRejected: false,
  };

  function isLiveAuthed() {
    return state.mode === 'live' && Boolean(state.base);
  }

  const basicAuth = (password) => {
    const bytes = new TextEncoder().encode(`aus:${password}`);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
    return `Basic ${btoa(bin)}`;
  };

  const clone = (value) => JSON.parse(JSON.stringify(value));
  const json = (data, status = 200, extraHeaders = {}) =>
    new Response(JSON.stringify(data), {
      status,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        ...extraHeaders,
      },
    });
  const errorJson = (status, code, message, hint) =>
    json({ error: { code, message, ...(hint ? { hint } : {}) } }, status);

  const realFetch = window.fetch ? window.fetch.bind(window) : null;
  const bootedAt = Date.now();
  let demoSettings = { target: (demo && demo.settings && demo.settings.target) || 75 };

  // ------------------------------------------------------------------
  // Embedded demo mode
  // ------------------------------------------------------------------
  function demoScheduler() {
    return {
      ...((demo && demo.scheduler) || {}),
      active: false,
      enabled: false,
      roll: null,
      nextRunAt: null,
      running: false,
      reason: 'demo_mode',
    };
  }

  function demoStatePayload() {
    return {
      ok: true,
      account: null,
      accounts: [],
      snapshot: clone(demo.snapshot),
      history: clone(demo.history || []),
      settings: { ...demoSettings },
      roll: 'demo',
      isDemo: true,
      scheduler: demoScheduler(),
      chrome: { connected: false },
    };
  }

  function demoApi(pathname, method, init) {
    if (pathname === '/api/health' && method === 'GET') {
      return json({
        ok: true,
        service: 'aus-attendance-tracker',
        demo: true,
        uptimeSeconds: Math.floor((Date.now() - bootedAt) / 1000),
        scheduler: { active: false },
        chrome: { connected: false },
      });
    }
    if (pathname === '/api/state' && method === 'GET') return json(demoStatePayload());
    if (pathname === '/api/accounts' && method === 'GET') return json({ ok: true, accounts: [] });
    if (pathname === '/api/demo' && method === 'POST') {
      return json({
        ok: true,
        demo: true,
        roll: 'demo',
        snapshot: clone(demo.snapshot),
        history: clone(demo.history || []),
        settings: { ...demoSettings },
        scheduler: demoScheduler(),
      });
    }
    if (pathname === '/api/settings' && method === 'POST') {
      let body = {};
      try {
        body = typeof (init && init.body) === 'string' ? JSON.parse(init.body) : {};
      } catch (_) {}
      const rawTarget = Number(body.target);
      if (!Number.isFinite(rawTarget) || rawTarget < 50 || rawTarget > 95) {
        return errorJson(400, 'BAD_REQUEST', 'Target must be between 50% and 95%.');
      }
      demoSettings = { ...demoSettings, target: Math.round(rawTarget * 100) / 100 };
      return json({
        ok: true,
        settings: { ...demoSettings },
        snapshot: clone(demo.snapshot),
        history: clone(demo.history || []),
        roll: 'demo',
      });
    }
    if (method === 'POST' || method === 'PUT' || method === 'DELETE') {
      return errorJson(403, 'DEMO_ONLY', DEMO_ONLY);
    }
    return errorJson(404, 'NOT_FOUND', 'Unknown API endpoint.');
  }

  // ------------------------------------------------------------------
  // Live backend mode
  // ------------------------------------------------------------------
  function emptyLiveState() {
    return {
      ok: true,
      account: null,
      accounts: [],
      snapshot: null,
      history: [],
      settings: { target: demoSettings.target || 75 },
      roll: null,
      isDemo: false,
      scheduler: demoScheduler(),
      chrome: { connected: false },
    };
  }

  function markAuthRejected(rejected) {
    state.authRejected = Boolean(rejected);
    if (!panelEls) return;
    updateConnectorChrome();
    if (state.authRejected) {
      setPanelMessage('The saved tracker password was rejected. Enter it again.', 'bad');
    }
  }

  // Only a tracker-gate 401 (HTTP Basic, error.code UNAUTHORIZED) means the
  // saved Tracker password is wrong. A 401 from /api/sync with
  // INVALID_CREDENTIALS is the AUS portal rejecting the student's roll +
  // ECAP password and must reach the app unchanged, exactly like on a device
  // that opened the hosted tracker directly.
  async function isTrackerAuthRejection(response) {
    if (!response || response.status !== 401) return false;
    try {
      const data = await response.clone().json();
      const code = data && data.error && data.error.code;
      if (code) return code === 'UNAUTHORIZED';
    } catch (_) {}
    // Legacy/plain 401 without an API error body is still a tracker gate.
    return true;
  }

  // Mirrors the client's pre-capabilities fallback. A Pages demo visitor's
  // first live sign-in cannot know the hosted server's advertised sync budget
  // yet (the demo /api/state is local), so live auth calls use their own
  // generous bound instead of letting the caller's shorter timer abort one
  // device with TIMEOUT while the server is still checking the portal.
  const LIVE_AUTH_TIMEOUT_MS = 185000;

  function transportErrorJson(status, code, message, hint) {
    const response = errorJson(status, code, message, hint);
    response.headers.set('X-AUS-Shim-Transport', '1');
    return response;
  }

  function isTransportFailure(response) {
    return Boolean(
      response &&
        response.headers &&
        response.headers.get('X-AUS-Shim-Transport') === '1'
    );
  }

  async function liveApi(pathname, url, method, init) {
    if (!state.base) {
      return errorJson(400, 'NO_BACKEND', 'Enter the hosted backend URL in the Tracker connector.');
    }
    const authHeader = state.password ? basicAuth(state.password) : '';

    const headers = new Headers((init && init.headers) || {});
    headers.set('Accept', 'application/json');
    if (init && init.body != null && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (authHeader) headers.set('Authorization', authHeader);

    const longCall = LIVE_AUTH_PATHS.has(pathname);
    const ownController = longCall && typeof AbortController === 'function' ? new AbortController() : null;
    const ownTimer = ownController ? setTimeout(() => ownController.abort(), LIVE_AUTH_TIMEOUT_MS) : null;
    const upstream = (base) =>
      realFetch(`${base}${pathname}${url.search}`, {
        method,
        headers,
        body: method === 'GET' || method === 'HEAD' ? undefined : init && init.body,
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'follow',
        signal: ownController ? ownController.signal : init && init.signal,
      });

    const migrateToBaked = () => {
      state.base = BAKED_BACKEND;
      state.password = '';
      writeStore(KEYS.customBase, '');
      writeStore(KEYS.base, '');
      writeStore(KEYS.pass, '');
      if (panelEls) updateConnectorChrome();
    };

    // A live GET must return a JSON API payload. Retired tunnel URLs, old
    // static hosts or a sleeping/relay-only deployment can answer 200 with
    // HTML or an empty error page, which used to look like "backend
    // unreachable" or strand the device on an empty login screen.
    const isJsonResponse = (res) => {
      const type = String((res && res.headers && res.headers.get('Content-Type')) || '').toLowerCase();
      return type.includes('json');
    };
    const isRetiredReadStatus = (status) => status === 404 || status >= 500;

    const timeoutJson = () =>
      transportErrorJson(
        504,
        'TIMEOUT',
        'The hosted tracker took too long to respond.',
        'The portal may be slow right now. Wait a moment and try again.'
      );
    // When a long sign-in/refresh request loses its connection or gets an HTML
    // gateway page, ask /api/health whether the tracker itself is still up. A
    // healthy backend means the proxy/gateway cut a slow portal wait (for
    // example while Turnstile was still running), not that the backend is
    // unreachable. Say "timed out" instead of sending the student chasing a
    // phantom offline error.
    const backendIsHealthy = async () => {
      try {
        const probeController = typeof AbortController === 'function' ? new AbortController() : null;
        const probeTimer = probeController ? setTimeout(() => probeController.abort(), 5000) : null;
        const probe = await realFetch(`${state.base}/api/health`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          mode: 'cors',
          credentials: 'omit',
          cache: 'no-store',
          signal: probeController ? probeController.signal : undefined,
        });
        if (probeTimer) clearTimeout(probeTimer);
        return Boolean(probe && probe.ok && isJsonResponse(probe));
      } catch (_) {
        return false;
      }
    };

    let response = null;
    let failedResponse = null;
    try {
      response = await upstream(state.base);
      if (method === 'GET') {
        if (!response.ok && isRetiredReadStatus(response.status)) {
          failedResponse = response;
          response = null;
        } else if (response.ok && !isJsonResponse(response)) {
          failedResponse = response;
          response = null;
        }
      } else if (longCall && response && response.status >= 500 && !isJsonResponse(response)) {
        // Gateway/proxy error page for a long POST; treat like a dropped call
        // and verify backend health below before deciding what to report.
        // Auth rejections (401/403) still pass through to the password prompt.
        failedResponse = response;
        response = null;
      }
    } catch (err) {
      if (err && (err.name === 'AbortError' || /abort|timeout/i.test(String(err.message || '')))) {
        if (ownTimer) clearTimeout(ownTimer);
        return timeoutJson();
      }
    }
    if (ownTimer) clearTimeout(ownTimer);

    // A device may still carry a dead or wrong connector URL from an older
    // build or a retired deployment. Before giving up, try the built-in
    // backend once for an idempotent GET (state + health) and, if it answers,
    // migrate the device to it. Explicit 401s are left alone so a protected
    // custom connector still asks for its password.
    if (!response && method === 'GET' && BAKED_BACKEND && state.base !== BAKED_BACKEND) {
      try {
        const recovered = await upstream(BAKED_BACKEND);
        if (recovered && recovered.ok && isJsonResponse(recovered)) {
          response = recovered;
          migrateToBaked();
        }
      } catch (_) {}
    }

    if (!response) {
      if (failedResponse && isJsonResponse(failedResponse)) {
        // The primary host answered with a usable error body; pass that JSON
        // through so the app can explain it instead of claiming total outage.
        return failedResponse;
      }
      if (longCall && (await backendIsHealthy())) {
        return timeoutJson();
      }
      return transportErrorJson(
        502,
        'BACKEND_UNREACHABLE',
        'Could not reach the hosted tracker backend. Check your connection and the backend URL.'
      );
    }

    if (await isTrackerAuthRejection(response)) {
      // Never hand a raw Basic-auth challenge to the browser; the app shows a
      // normal sign-in error and the connector can update the saved password.
      markAuthRejected(true);
      return errorJson(
        401,
        'UNAUTHORIZED',
        'The hosted tracker rejected the saved password.',
        'Open the Tracker connector with ?connect=1 and enter the current tracker password.'
      );
    }
    if (response.ok && pathname !== '/api/health') {
      markAuthRejected(false);
      // A successful live sign-in/sync confirms this device should stay live
      // on the next visit even if it previously viewed the read-only demo.
      if (LIVE_AUTH_PATHS.has(pathname)) writeStore(KEYS.mode, 'live');
    }
    return response;
  }

  window.fetch = async function connectedFetch(input, init) {
    const raw = typeof input === 'string' ? input : (input && input.url) || '';
    let url = null;
    try {
      url = new URL(raw, location.href);
    } catch (_) {}
    const method = String((init && init.method) || 'GET').toUpperCase();

    let pathname = '';
    if (url && url.origin === location.origin && url.pathname.startsWith('/api/')) {
      pathname = url.pathname;
    } else if (state.base && raw.startsWith(`${state.base}/api/`)) {
      const base = new URL(state.base);
      if (url && url.origin === base.origin && url.pathname.startsWith(`${base.pathname}/api/`)) {
        pathname = url.pathname.slice(base.pathname.length);
      }
    }

    if (pathname) {
      if (state.mode === 'live') {
        return liveApi(pathname, url, method, init);
      }
      if (method === 'POST' && LIVE_AUTH_PATHS.has(pathname) && (API_BACKEND || state.base)) {
        const base = normalizeBase(state.base || readStore(KEYS.customBase) || BAKED_BACKEND);
        if (base) {
          const previousMode = state.mode;
          state.base = base;
          state.mode = 'live';
          state.authRejected = false;
          updateConnectorCopy();
          const response = await liveApi(pathname, url, method, init);
          if (isTransportFailure(response)) {
            // A transient network/proxy blip must not persist live mode or a
            // backend URL, or reloading the page strands the device on the
            // connection error instead of returning to the working login UI.
            state.mode = previousMode;
            updateConnectorCopy();
            if (panelEls) updateConnectorChrome();
          } else if (await isTrackerAuthRejection(response)) {
            // A protected backend still needs its tracker password; keep the
            // demo fallback instead of leaving this device stuck on 401.
            state.mode = 'demo';
            state.authRejected = false;
            writeStore(KEYS.mode, '');
            updateConnectorCopy();
            if (panelEls) updateConnectorChrome();
          } else {
            // The baked default is not personal state: it follows each new
            // Pages build. Only an explicit connector override is persisted.
            if (base === BAKED_BACKEND) writeStore(KEYS.base, '');
            else writeStore(KEYS.base, base);
            writeStore(KEYS.mode, 'live');
          }
          return response;
        }
      }
      if (!demo) return errorJson(503, 'NO_DEMO_DATA', 'No embedded demo snapshot was built into this site.');
      return demoApi(pathname, method, init);
    }
    if (realFetch) return realFetch(input, init);
    throw new Error('Network access is unavailable.');
  };

  // No cross-origin SSE stream (EventSource cannot send Authorization); the
  // app's existing 30 s state poll and 45 s health poll refresh live data.
  class PollingEventSource {
    constructor() {
      // No synthetic open/error events: the app's /api/state and /api/health
      // polls own connection state, so a fake "open" cannot clear a real
      // server-down banner.
      this.readyState = 1;
      this.onopen = null;
      this.onmessage = null;
      this.onerror = null;
    }
    close() {
      this.readyState = 2;
    }
    addEventListener(name, fn) {
      if (name === 'open' && typeof fn === 'function') this.onopen = fn;
      if (name === 'message' && typeof fn === 'function') this.onmessage = fn;
    }
  }
  window.EventSource = PollingEventSource;

  // ------------------------------------------------------------------
  // Connector UI
  // ------------------------------------------------------------------
  let panelEls = null;

  function connectionSummary() {
    if (isLiveAuthed()) {
      return state.authRejected
        ? 'Backend needs a password — enter it below'
        : 'Live backend connected';
    }
    if (state.mode === 'live') return 'Enter a backend URL to sync';
    return API_BACKEND ? 'Demo mode — sign in to connect live' : 'Read-only demo mode';
  }

  function injectStyles() {
    if (document.getElementById('ausConnectorStyles')) return;
    const style = document.createElement('style');
    style.id = 'ausConnectorStyles';
    style.textContent = `
      #ausConnectorPanel{position:fixed;left:16px;bottom:16px;z-index:170;width:min(372px,calc(100vw - 24px));max-height:calc(100vh - 32px);overflow-y:auto;box-sizing:border-box;padding:16px;border:1px solid var(--line-strong,#34343c);border-radius:14px;background:var(--bg-card,#121216);color:var(--text,#f4f4f6);box-shadow:0 24px 60px rgba(0,0,0,.5);font:400 13px/1.5 inherit}
      #ausConnectorPanel[hidden]{display:none}
      #ausConnectorPanel button:focus-visible,#ausConnectorPanel input:focus-visible{outline:2px solid var(--accent,#7173ff);outline-offset:2px}
      #ausConnectorPanel .aus-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:6px}
      #ausConnectorPanel .aus-head strong{font-size:14px}
      #ausConnectorPanel .aus-x{background:none;border:0;color:var(--text-muted,#9a9aa6);font-size:20px;line-height:1;cursor:pointer;padding:2px 6px}
      #ausConnectorPanel p{margin:0 0 10px;color:var(--text-soft,#c8c8d2);font-size:12px}
      #ausConnectorPanel .aus-status{display:flex;align-items:center;gap:7px;margin:0 0 10px;font-size:12px;color:var(--text-soft,#c8c8d2)}
      #ausConnectorPanel .aus-status .aus-dot{width:8px;height:8px;border-radius:50%;background:var(--warn,#f5a524)}
      #ausConnectorPanel.is-live .aus-status .aus-dot{background:var(--good,#22c55e)}
      #ausConnectorPanel.is-error .aus-status .aus-dot{background:var(--bad,#f43f5e)}
      #ausConnectorPanel label{display:block;margin:0 0 9px;font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--text-muted,#9a9aa6)}
      #ausConnectorPanel input{display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:9px 10px;border:1px solid var(--line-strong,#34343c);border-radius:8px;background:var(--bg,#09090b);color:var(--text,#f4f4f6);font:500 13px/1.3 inherit;text-transform:none;letter-spacing:0}
      #ausConnectorPanel .aus-row{display:flex;flex-wrap:wrap;gap:7px;margin-top:12px}
      #ausConnectorPanel .aus-row button{flex:1 1 auto;padding:9px 10px;border:1px solid var(--line-strong,#34343c);border-radius:8px;background:transparent;color:var(--text,#f4f4f6);font:600 11px/1.2 inherit;letter-spacing:.03em;cursor:pointer}
      #ausConnectorPanel .aus-row button.is-primary{background:var(--accent,#7173ff);border-color:var(--accent,#7173ff);color:#fff}
      #ausConnectorPanel .aus-msg{min-height:18px;margin-top:9px;font-size:12px;color:var(--text-soft,#c8c8d2)}
      #ausConnectorPanel .aus-msg.is-ok{color:var(--good,#22c55e)}
      #ausConnectorPanel .aus-msg.is-bad{color:var(--bad,#f43f5e)}
      @media (max-width:560px){#ausConnectorPanel{left:12px;bottom:12px}}
    `;
    document.head.appendChild(style);
  }

  function setPanelMessage(text, kind) {
    if (!panelEls) return;
    panelEls.msg.textContent = text || '';
    panelEls.msg.className = `aus-msg${kind ? ` is-${kind}` : ''}`;
  }

  function updateConnectorCopy() {
    const progress = document.querySelector('#loginForm .progress-sub');
    if (!progress) return;
    if (!progress.dataset.origText) progress.dataset.origText = progress.textContent;
    progress.textContent =
      state.mode === 'live'
        ? 'This page is connected to your hosted tracker. Sign in with your ECAP credentials; later syncs reuse the saved portal session.'
        : API_BACKEND
          ? 'Signing in connects to the hosted tracker. Later syncs reuse the saved portal session while it stays alive.'
          : 'Read-only preview. Append ?connect=1 to configure a hosted tracker backend.';
  }

  function updateConnectorChrome() {
    if (!panelEls) return;
    updateConnectorCopy();
    const live = isLiveAuthed();
    panelEls.panel.classList.toggle('is-live', live && !state.authRejected);
    panelEls.panel.classList.toggle('is-error', state.authRejected);
    panelEls.statusText.textContent = connectionSummary();
    panelEls.base.value = state.base || '';
    panelEls.pass.value = '';
    panelEls.pass.placeholder = state.password
      ? 'Saved on this device — enter to change'
      : 'Optional — only if the tracker asks for one';
    panelEls.demo.textContent = state.mode === 'demo' ? 'Demo is active' : 'Use read-only demo';
    panelEls.demo.disabled = state.mode === 'demo';
  }

  function openPanel(open) {
    if (!panelEls) return;
    panelEls.panel.hidden = !open;
    if (open) updateConnectorChrome();
  }

  async function connectBackend() {
    if (!panelEls) return;
    const base = normalizeBase(panelEls.base.value);
    const typed = panelEls.pass.value;
    const password = typed || state.password;
    if (!base) return setPanelMessage('Enter the https:// backend URL.', 'bad');
    setPanelMessage('Testing the backend connection…', '');
    panelEls.save.disabled = true;
    try {
      const headers = { Accept: 'application/json' };
      if (password) headers.Authorization = basicAuth(password);
      const res = await realFetch(`${base}/api/state`, {
        method: 'GET',
        headers,
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
      });
      if (res.status === 401) {
        return setPanelMessage(
          password
            ? 'Password rejected by the tracker backend. Check the tracker password.'
            : 'This backend requires the tracker password.',
          'bad'
        );
      }
      if (!res.ok) return setPanelMessage(`Backend answered HTTP ${res.status}.`, 'bad');
      const data = await res.json().catch(() => null);
      if (!data || data.ok !== true) return setPanelMessage('Unexpected reply from the backend.', 'bad');
      writeStore(KEYS.customBase, base === BAKED_BACKEND ? '' : base);
      writeStore(KEYS.base, base === BAKED_BACKEND ? '' : base);
      writeStore(KEYS.pass, password);
      writeStore(KEYS.mode, 'live');
      state.base = base;
      state.password = password;
      state.mode = 'live';
      state.authRejected = false;
      setPanelMessage('Connected. Reloading the tracker…', 'ok');
      setTimeout(() => { location.href = location.pathname; }, 500);
    } catch (_) {
      setPanelMessage(
        'Could not reach the backend. Check the URL and your connection.',
        'bad'
      );
    } finally {
      panelEls.save.disabled = false;
    }
  }

  function useDemoMode() {
    writeStore(KEYS.mode, 'demo');
    state.mode = 'demo';
    setPanelMessage('Switching to the embedded demo…', 'ok');
    setTimeout(() => { location.href = location.pathname; }, 250);
  }

  function disconnectBackend() {
    writeStore(KEYS.pass, '');
    writeStore(KEYS.mode, 'demo');
    writeStore(KEYS.customBase, '');
    writeStore(KEYS.base, '');
    state.password = '';
    state.base = BAKED_BACKEND;
    state.mode = 'demo';
    state.authRejected = false;
    setPanelMessage('Back to the read-only demo…', 'ok');
    setTimeout(() => { location.href = location.pathname; }, 250);
  }

  function mountConnector() {
    if (!document.body) return;
    updateConnectorCopy();
    if (panelEls || !CONNECT_REQUESTED) return;
    injectStyles();

    const panel = document.createElement('section');
    panel.id = 'ausConnectorPanel';
    panel.setAttribute('aria-label', 'Tracker backend connector');
    panel.innerHTML = `
      <div class="aus-head"><strong>Tracker connector</strong><button class="aus-x" type="button" aria-label="Close connector">×</button></div>
      <div class="aus-status"><span class="aus-dot"></span><span class="aus-status-text"></span></div>
      <p>Optional: change the hosted backend URL or tracker password. Signing in on the login screen connects the hosted tracker automatically. Leave the password blank unless that backend asks for one; it stays only in this browser.</p>
      <label>Backend URL<input class="aus-base" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://your-tracker.onrender.com"></label>
      <label>Tracker password<input class="aus-pass" type="password" autocomplete="off" spellcheck="false"></label>
      <div class="aus-row">
        <button class="aus-save is-primary" type="button">Save &amp; connect</button>
        <button class="aus-demo" type="button">Use read-only demo</button>
        <button class="aus-forget" type="button">Disconnect</button>
      </div>
      <div class="aus-msg" role="status"></div>
    `;

    document.body.appendChild(panel);
    panelEls = {
      panel,
      statusText: panel.querySelector('.aus-status-text'),
      base: panel.querySelector('.aus-base'),
      pass: panel.querySelector('.aus-pass'),
      save: panel.querySelector('.aus-save'),
      demo: panel.querySelector('.aus-demo'),
      forget: panel.querySelector('.aus-forget'),
      msg: panel.querySelector('.aus-msg'),
    };

    panel.querySelector('.aus-x').addEventListener('click', () => openPanel(false));
    panelEls.save.addEventListener('click', connectBackend);
    panelEls.demo.addEventListener('click', useDemoMode);
    panelEls.forget.addEventListener('click', disconnectBackend);
    panelEls.pass.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') connectBackend();
    });
    updateConnectorChrome();

    openPanel(true);
    if (state.authRejected) {
      setPanelMessage('This backend requires the tracker password. Enter it above.', 'bad');
    } else if (state.mode !== 'live' && API_BACKEND) {
      setPanelMessage('Sign in on the login screen to connect the hosted tracker, or change the backend here.', '');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountConnector);
  else mountConnector();
})();
