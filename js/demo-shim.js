/* AUS Tracker — static demo + live-backend connector (GitHub Pages).
 *
 * In demo mode every same-origin /api/* call is answered from the embedded
 * demo payload so the real frontend runs unchanged without a server.
 *
 * In live mode the same API calls are forwarded (CORS) to the hosted tracker
 * backend (for example the Railway deployment) with HTTP Basic credentials
 * entered by the owner. The password is stored only in this browser's
 * localStorage and is never embedded in this public site.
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
    pass: 'aus-connector-basic',
  };
  const DEMO_ONLY =
    'This is the read-only demo. Switch the Tracker connector to live mode to use the hosted backend.';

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

  const state = {
    mode: readStore(KEYS.mode) || (API_BACKEND ? 'live' : 'demo'),
    base: normalizeBase(readStore(KEYS.base) || API_BACKEND),
    password: readStore(KEYS.pass) || '',
    authRejected: false,
  };

  function isLiveAuthed() {
    return state.mode === 'live' && Boolean(state.base) && Boolean(state.password);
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
      if (!Number.isFinite(rawTarget) || rawTarget < 60 || rawTarget > 95) {
        return errorJson(400, 'BAD_REQUEST', 'Target must be between 60% and 95%.');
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
      openPanel(true);
      setPanelMessage('The saved backend password was rejected. Enter it again.', 'bad');
    }
  }

  async function liveApi(pathname, url, method, init) {
    if (!state.base) {
      return errorJson(400, 'NO_BACKEND', 'Enter the hosted backend URL in the Tracker connector.');
    }
    const authHeader = state.password ? basicAuth(state.password) : '';
    if (!authHeader && pathname !== '/api/health') {
      return errorJson(
        401,
        'CONNECTOR_AUTH',
        'Enter the tracker password in the Tracker connector to use the live backend.'
      );
    }

    const headers = new Headers((init && init.headers) || {});
    headers.set('Accept', 'application/json');
    if (init && init.body != null && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (authHeader) headers.set('Authorization', authHeader);

    let response;
    try {
      response = await realFetch(`${state.base}${pathname}${url.search}`, {
        method,
        headers,
        body: method === 'GET' || method === 'HEAD' ? undefined : init && init.body,
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'follow',
        signal: init && init.signal,
      });
    } catch (err) {
      return errorJson(
        502,
        'BACKEND_UNREACHABLE',
        `Could not reach the tracker backend at ${state.base}. ${String((err && err.message) || '')}`.trim()
      );
    }

    if (response.status === 401 && pathname === '/api/state' && method === 'GET') {
      // Keep the app on its login screen instead of a native Basic auth prompt.
      if (authHeader) markAuthRejected(true);
      return json(emptyLiveState());
    }
    if (response.ok) markAuthRejected(false);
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
        if (!state.password && pathname === '/api/state' && method === 'GET') {
          return json(emptyLiveState());
        }
        return liveApi(pathname, url, method, init);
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
      this.readyState = 0;
      this.onopen = null;
      this.onmessage = null;
      this.onerror = null;
      setTimeout(() => {
        this.readyState = 1;
        if (typeof this.onopen === 'function') {
          try {
            this.onopen({ type: 'open' });
          } catch (_) {}
        }
      }, 50);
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
        ? 'Backend password rejected — update it'
        : 'Backend connected · live mode';
    }
    if (state.mode === 'live') return 'Connect the backend to sync';
    return 'Read-only demo mode';
  }

  function injectStyles() {
    if (document.getElementById('ausConnectorStyles')) return;
    const style = document.createElement('style');
    style.id = 'ausConnectorStyles';
    style.textContent = `
      body{padding-bottom:68px}
      #ausConnectorPill{position:fixed;left:16px;bottom:16px;z-index:165;display:inline-flex;align-items:center;gap:7px;max-width:calc(100vw - 32px);box-sizing:border-box;padding:9px 12px;border:1px solid var(--line-strong,#34343c);border-radius:999px;background:var(--bg-card,#121216);color:var(--text-soft,#c8c8d2);font:600 11px/1.2 inherit;letter-spacing:.04em;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.35)}
      #ausConnectorPill .aus-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #ausConnectorPill:focus-visible,#ausConnectorPanel button:focus-visible,#ausConnectorPanel input:focus-visible{outline:2px solid var(--accent,#7173ff);outline-offset:2px}
      #ausConnectorPill .aus-dot{width:8px;height:8px;border-radius:50%;background:var(--warn,#f5a524);flex:none}
      #ausConnectorPill.is-live .aus-dot{background:var(--good,#22c55e)}
      #ausConnectorPill.is-error .aus-dot{background:var(--bad,#f43f5e)}
      #ausConnectorPanel{position:fixed;left:16px;bottom:62px;z-index:170;width:min(372px,calc(100vw - 24px));max-height:calc(100vh - 84px);overflow-y:auto;box-sizing:border-box;padding:16px;border:1px solid var(--line-strong,#34343c);border-radius:14px;background:var(--bg-card,#121216);color:var(--text,#f4f4f6);box-shadow:0 24px 60px rgba(0,0,0,.5);font:400 13px/1.5 inherit}
      #ausConnectorPanel[hidden]{display:none}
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
      @media (max-width:560px){#ausConnectorPill{left:12px;bottom:12px}#ausConnectorPanel{left:12px;bottom:56px}}
    `;
    document.head.appendChild(style);
  }

  function setPanelMessage(text, kind) {
    if (!panelEls) return;
    panelEls.msg.textContent = text || '';
    panelEls.msg.className = `aus-msg${kind ? ` is-${kind}` : ''}`;
  }

  function updateConnectorCopy() {
    const note = document.querySelector('#loginForm .login-note > span:last-child');
    const progress = document.querySelector('#loginForm .progress-sub');
    const live = state.mode === 'live';
    if (!live) {
      if (note) {
        if (!note.dataset.origHtml) note.dataset.origHtml = note.innerHTML;
        note.innerHTML = '<strong>Read-only sample.</strong> This GitHub Pages build runs a local demo in your browser. To load real attendance, open the Tracker connector (bottom-left), connect your hosted tracker, then sign in with your roll number and ECAP password.';
      }
      if (progress) {
        if (!progress.dataset.origText) progress.dataset.origText = progress.textContent;
        progress.textContent = 'Opening the sample dashboard…';
      }
      return;
    }
    if (note) {
      if (!note.dataset.origHtml) note.dataset.origHtml = note.innerHTML;
      note.innerHTML = '<strong>Connected to your hosted tracker.</strong> Your ECAP password is used once for this sign-in and never stored. If the hosted server cannot solve Cloudflare Turnstile, run <code>npm run turnstile:arm</code> on your home PC and submit the login within about 4 minutes. Later syncs reuse the saved session without a password.';
    }
    if (progress) {
      if (!progress.dataset.origText) progress.dataset.origText = progress.textContent;
      progress.textContent = 'Signing in through the hosted tracker and reading attendance…';
    }
  }

  function updateConnectorChrome() {
    if (!panelEls) return;
    updateConnectorCopy();
    const live = isLiveAuthed();
    panelEls.pill.classList.toggle('is-live', live && !state.authRejected);
    panelEls.pill.classList.toggle('is-error', state.authRejected);
    panelEls.pill.querySelector('.aus-label').textContent = live
      ? state.authRejected
        ? 'BACKEND · RE-ENTER PASSWORD'
        : 'BACKEND · CONNECTED'
      : state.mode === 'live'
        ? 'CONNECT BACKEND'
        : 'DEMO · CONNECT BACKEND';
    panelEls.panel.classList.toggle('is-live', live && !state.authRejected);
    panelEls.panel.classList.toggle('is-error', state.authRejected);
    panelEls.statusText.textContent = connectionSummary();
    panelEls.base.value = state.base || '';
    panelEls.pass.value = '';
    panelEls.pass.placeholder = state.password ? 'Saved on this device — enter to change' : 'APP_PASSWORD';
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
    if (!password) return setPanelMessage('Enter the tracker password (APP_PASSWORD).', 'bad');
    setPanelMessage('Testing the backend connection…', '');
    panelEls.save.disabled = true;
    try {
      const res = await realFetch(`${base}/api/state`, {
        method: 'GET',
        headers: { Accept: 'application/json', Authorization: basicAuth(password) },
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
      });
      if (res.status === 401) {
        const local = base === normalizeBase(API_BACKEND);
        return setPanelMessage(
          local
            ? 'Password rejected by the tracker backend. Check APP_PASSWORD.'
            : 'Password rejected (HTTP 401).',
          'bad'
        );
      }
      if (!res.ok) return setPanelMessage(`Backend answered HTTP ${res.status}.`, 'bad');
      const data = await res.json().catch(() => null);
      if (!data || data.ok !== true) return setPanelMessage('Unexpected reply from the backend.', 'bad');
      writeStore(KEYS.base, base);
      writeStore(KEYS.pass, password);
      writeStore(KEYS.mode, 'live');
      state.base = base;
      state.password = password;
      state.mode = 'live';
      state.authRejected = false;
      setPanelMessage('Connected. Reloading the tracker…', 'ok');
      setTimeout(() => location.reload(), 500);
    } catch (_) {
      setPanelMessage(
        'Could not reach the backend. Check the URL and that this origin is in AUS_ALLOWED_ORIGINS.',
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
    setTimeout(() => location.reload(), 250);
  }

  function disconnectBackend() {
    writeStore(KEYS.pass, '');
    writeStore(KEYS.mode, 'live');
    writeStore(KEYS.base, API_BACKEND);
    state.password = '';
    state.base = normalizeBase(API_BACKEND);
    state.mode = API_BACKEND ? 'live' : 'demo';
    state.authRejected = false;
    setPanelMessage('Saved password removed. Reloading…', 'ok');
    setTimeout(() => location.reload(), 250);
  }

  function mountConnector() {
    if (panelEls || !document.body) return;
    injectStyles();

    const pill = document.createElement('button');
    pill.type = 'button';
    pill.id = 'ausConnectorPill';
    pill.innerHTML = '<span class="aus-dot"></span><span class="aus-label"></span>';

    const panel = document.createElement('section');
    panel.id = 'ausConnectorPanel';
    panel.setAttribute('aria-label', 'Tracker backend connector');
    panel.hidden = true;
    panel.innerHTML = `
      <div class="aus-head"><strong>Tracker connector</strong><button class="aus-x" type="button" aria-label="Close connector">×</button></div>
      <div class="aus-status"><span class="aus-dot"></span><span class="aus-status-text"></span></div>
      <p>Live mode forwards this UI to the hosted tracker backend. The Basic auth password stays only in this browser.</p>
      <label>Backend URL<input class="aus-base" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://your-tracker.up.railway.app"></label>
      <label>Tracker password<input class="aus-pass" type="password" autocomplete="off" spellcheck="false"></label>
      <div class="aus-row">
        <button class="aus-save is-primary" type="button">Save &amp; connect</button>
        <button class="aus-demo" type="button">Use read-only demo</button>
        <button class="aus-forget" type="button">Forget password</button>
      </div>
      <div class="aus-msg" role="status"></div>
    `;

    document.body.appendChild(pill);
    document.body.appendChild(panel);
    panelEls = {
      pill,
      panel,
      statusText: panel.querySelector('.aus-status-text'),
      base: panel.querySelector('.aus-base'),
      pass: panel.querySelector('.aus-pass'),
      save: panel.querySelector('.aus-save'),
      demo: panel.querySelector('.aus-demo'),
      forget: panel.querySelector('.aus-forget'),
      msg: panel.querySelector('.aus-msg'),
    };

    pill.addEventListener('click', () => openPanel(panel.hidden));
    panel.querySelector('.aus-x').addEventListener('click', () => openPanel(false));
    panelEls.save.addEventListener('click', connectBackend);
    panelEls.demo.addEventListener('click', useDemoMode);
    panelEls.forget.addEventListener('click', disconnectBackend);
    panelEls.pass.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') connectBackend();
    });
    updateConnectorChrome();

    const firstRunLive = state.mode === 'live' && !isLiveAuthed();
    if (firstRunLive || state.authRejected) {
      openPanel(true);
      if (state.authRejected) {
        setPanelMessage('The saved backend password was rejected. Enter it again.', 'bad');
      } else if (API_BACKEND) {
        setPanelMessage('Enter the tracker password to go live, or open the read-only demo.', '');
      }
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountConnector);
  else mountConnector();
})();
