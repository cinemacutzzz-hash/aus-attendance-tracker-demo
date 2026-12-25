/* AUS Tracker — static demo shim (GitHub Pages).
 * Intercepts same-origin /api/* calls and answers them from the embedded demo
 * payload so the real frontend runs unchanged without a server. */
(function () {
  'use strict';

  const demo = window.__AUS_STATIC_DEMO__;
  if (!demo) return;
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const json = (data, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  const errorJson = (status, code, message, hint) =>
    json({ error: { code, message, ...(hint ? { hint } : {}) } }, status);

  const DEMO_ONLY = 'This is the read-only GitHub Pages demo. Real ECAP login and auto-sync need the hosted tracker.';
  const bootedAt = Date.now();
  let settings = { target: (demo.settings && demo.settings.target) || 75 };

  function scheduler() {
    return {
      ...(demo.scheduler || {}),
      active: false,
      enabled: false,
      roll: null,
      nextRunAt: null,
      running: false,
      reason: 'demo_mode',
    };
  }

  function statePayload() {
    return {
      ok: true,
      account: null,
      accounts: [],
      snapshot: clone(demo.snapshot),
      history: clone(demo.history || []),
      settings: { ...settings },
      roll: 'demo',
      isDemo: true,
      scheduler: scheduler(),
      chrome: { connected: false },
    };
  }

  function demoPayload() {
    return {
      ok: true,
      demo: true,
      roll: 'demo',
      snapshot: clone(demo.snapshot),
      history: clone(demo.history || []),
      settings: { ...settings },
      scheduler: scheduler(),
    };
  }

  const realFetch = window.fetch ? window.fetch.bind(window) : null;

  window.fetch = async function demoFetch(input, init) {
    const raw = typeof input === 'string' ? input : (input && input.url) || '';
    let url = null;
    try {
      url = new URL(raw, location.href);
    } catch (_) {}
    if (url && url.origin === location.origin && url.pathname.startsWith('/api/')) {
      const method = String((init && init.method) || 'GET').toUpperCase();
      const path = url.pathname;
      if (path === '/api/health' && method === 'GET') {
        return json({
          ok: true,
          service: 'aus-attendance-tracker',
          demo: true,
          uptimeSeconds: Math.floor((Date.now() - bootedAt) / 1000),
          scheduler: { active: false },
          chrome: { connected: false },
        });
      }
      if (path === '/api/state' && method === 'GET') return json(statePayload());
      if (path === '/api/accounts' && method === 'GET') return json({ ok: true, accounts: [] });
      if (path === '/api/demo' && method === 'POST') return json(demoPayload());
      if (path === '/api/settings' && method === 'POST') {
        let body = {};
        try {
          body = typeof (init && init.body) === 'string' ? JSON.parse(init.body) : {};
        } catch (_) {}
        const rawTarget = Number(body.target);
        if (!Number.isFinite(rawTarget) || rawTarget < 60 || rawTarget > 95) {
          return errorJson(400, 'BAD_REQUEST', 'Target must be between 60% and 95%.');
        }
        settings = { ...settings, target: Math.round(rawTarget * 100) / 100 };
        return json({
          ok: true,
          settings: { ...settings },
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
    if (realFetch) return realFetch(input, init);
    throw new Error('Static demo cannot reach external endpoints.');
  };

  // The live app subscribes to /api/events; a static host has no SSE stream.
  class DemoEventSource {
    constructor(url) {
      this.url = url;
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
  window.EventSource = DemoEventSource;
})();
