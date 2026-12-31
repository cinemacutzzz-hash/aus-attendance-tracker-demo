/* AUS Tracker — core helpers, analytics and shared client state. */
(function () {
  'use strict';

  const App = (window.AUS = window.AUS || {});

  // ---------------------------------------------------------------------
  // DOM + formatting helpers
  // ---------------------------------------------------------------------
  App.$ = (sel, root) => (root || document).querySelector(sel);
  App.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  App.esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch]);

  App.storageGet = (key) => {
    try {
      return window.localStorage.getItem(key);
    } catch (_) {
      return null;
    }
  };
  App.storageSet = (key, value) => {
    try {
      window.localStorage.setItem(key, value);
    } catch (_) {}
  };

  App.normalizeRoll = (value) => String(value || '').replace(/\s+/g, '').toUpperCase();
  App.isRoll = (value) => /^[A-Z0-9]{4,20}$/.test(String(value || ''));

  // ---------------------------------------------------------------------
  // Per-browser visitor workspace token
  // ---------------------------------------------------------------------
  // The hosted tracker stores each browser's accounts, history and settings in
  // its own slice keyed by a random token generated here. Sharing the link
  // shares only the site: another browser generates a different token and can
  // never see this browser's saved accounts. The owner's existing accounts
  // live behind an owner token supplied once as #owner=... and kept only on
  // the owner's device; the hash is removed from the address bar so copying
  // the link afterwards does not carry it.
  const VISITOR_TOKEN_KEY = 'aus-visitor-token';
  const OWNER_TOKEN_KEY = 'aus-owner-token';
  const TOKEN_RE = /^[A-Za-z0-9_-]{16,256}$/;

  function randomToken() {
    const bytes = new Uint8Array(24);
    try {
      if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
        window.crypto.getRandomValues(bytes);
      } else {
        throw new Error('no crypto');
      }
    } catch (_) {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    let out = '';
    for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0');
    return out;
  }

  App.visitorToken = () => {
    let token = '';
    try {
      token = window.localStorage.getItem(VISITOR_TOKEN_KEY) || '';
    } catch (_) {}
    if (TOKEN_RE.test(token)) return token;
    token = randomToken();
    App.storageSet(VISITOR_TOKEN_KEY, token);
    return token;
  };

  App.ownerToken = () => {
    try {
      const loc = window.location || {};
      const hash = String(loc.hash || '');
      const match = hash.match(/(?:^#|&)owner=([A-Za-z0-9_-]{16,256})/);
      if (match) {
        App.storageSet(OWNER_TOKEN_KEY, match[1]);
        try {
          const clean = `${loc.pathname || '/'}${loc.search || ''}`;
          window.history.replaceState(null, '', clean);
        } catch (_) {}
        return match[1];
      }
    } catch (_) {}
    const saved = App.storageGet(OWNER_TOKEN_KEY) || '';
    return TOKEN_RE.test(saved) ? saved : '';
  };

  // Every API request and SSE stream carries this value. The owner token maps
  // to the legacy root store; any other token maps to an isolated visitor slice.
  App.visitorHeader = () => App.ownerToken() || App.visitorToken();

  // Hosted tracker instances keep one shared cache, so the browser must
  // remember which roll number THIS device connected to and which saved
  // accounts it has actually used. Otherwise a fresh device could land on
  // whoever synced last and see someone else's old attendance. Local dev
  // keeps behaving the same once a login stores these keys.
  App.knownRolls = () => {
    try {
      const parsed = JSON.parse(App.storageGet('aus-known-rolls') || '[]');
      if (!Array.isArray(parsed)) return [];
      return Array.from(new Set(parsed.map((r) => App.normalizeRoll(r)).filter(App.isRoll)));
    } catch (_) {
      return [];
    }
  };
  App.rememberRoll = (value) => {
    const roll = App.normalizeRoll(value);
    if (!App.isRoll(roll)) return;
    const next = Array.from(new Set([roll, ...App.knownRolls()]));
    App.storageSet('aus-known-rolls', JSON.stringify(next));
  };
  App.forgetRoll = (value) => {
    const roll = App.normalizeRoll(value);
    if (!roll) return;
    App.storageSet('aus-known-rolls', JSON.stringify(App.knownRolls().filter((r) => r !== roll)));
    if (App.activeRoll() === roll) App.clearActiveRoll();
    if (App.normalizeRoll(App.storageGet('aus-auth-focus-roll') || '') === roll) {
      App.storageSet('aus-auth-focus-roll', '');
    }
  };
  App.activeRoll = () => {
    const roll = App.normalizeRoll(App.storageGet('aus-active-roll') || '');
    return App.isRoll(roll) ? roll : '';
  };
  App.setActiveRoll = (value) => {
    const roll = App.normalizeRoll(value);
    if (App.isRoll(roll)) App.storageSet('aus-active-roll', roll);
  };
  App.clearActiveRoll = () => {
    try {
      window.localStorage.removeItem('aus-active-roll');
    } catch (_) {
      App.storageSet('aus-active-roll', '');
    }
  };
  App.filterKnownAccounts = (list) => {
    const known = new Set(App.knownRolls());
    return (Array.isArray(list) ? list : []).filter(
      (a) => a && known.has(App.normalizeRoll(a.roll || a.rollNumber || ''))
    );
  };
  // Never call bare /api/state from a fresh browser: a hosted server answers
  // that with its globally last-used account. Ask only for this device's roll,
  // or explicitly for an unbound (login-screen) state.
  App.initialStatePath = () => {
    const active = App.activeRoll();
    return active ? `/api/state?roll=${encodeURIComponent(active)}` : '/api/state?unbound=1';
  };

  App.fmtNum = (value) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    return String(Math.round(n * 100) / 100);
  };
  App.fmtPct = (value) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    return `${Math.round(n * 100) / 100}%`;
  };

  App.parseAnyDate = (value) => {
    if (!value) return null;
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
    if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(value).trim());
    if (dmy) return new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  };

  App.formatLongDate = (value) => {
    const d = value instanceof Date ? value : App.parseAnyDate(value);
    if (!d) return '';
    try {
      return new Intl.DateTimeFormat('en-IN', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(d);
    } catch (_) {
      return d.toDateString();
    }
  };

  App.formatDateTime = (ts) => {
    if (!ts) return '—';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '—';
    try {
      return new Intl.DateTimeFormat('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(d);
    } catch (_) {
      return d.toLocaleString();
    }
  };

  App.formatRelative = (ts) => {
    if (!ts) return 'never';
    const d = new Date(ts);
    const diff = Date.now() - d.getTime();
    if (!Number.isFinite(diff)) return 'recently';
    if (diff < 0) return App.formatDateTime(ts);
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days === 1) return 'yesterday';
    if (days < 7) return `${days}d ago`;
    return App.formatDateTime(ts);
  };

  App.initials = (name, roll) => {
    const clean = String(name || '').trim();
    if (clean) {
      const words = clean.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w));
      if (words.length >= 2) return (words[0][0] + words[words.length - 1][0]).toUpperCase();
      if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    }
    const r = String(roll || '').replace(/[^A-Za-z0-9]/g, '');
    return r ? r.slice(-2).toUpperCase() : '--';
  };

  App.localDayName = (date) => {
    const d = date || new Date();
    return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()];
  };

  // Portal names arrive in ALL CAPS ("NARAHARISETTI MANI VIKRAM"). Display them
  // in title case, but leave names that already carry mixed case untouched.
  App.displayName = (value) => {
    const s = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
    if (!s) return '';
    if (s !== s.toUpperCase()) return s;
    return s.toLowerCase().replace(/(^|[\s'’.-])([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
  };

  // ---------------------------------------------------------------------
  // Icons (static, trusted SVG snippets)
  // ---------------------------------------------------------------------
  const ICONS = {
    check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
    alert: '<path d="M12 3 2.8 19.5h18.4L12 3Z"/><path d="M12 9.5v4.5M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.6-4.2L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.2L20 16M20 20v-4h-4"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15.5H6.5A2.5 2.5 0 0 0 4 21V5.5Z"/><path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20"/>',
    inbox: '<path d="M4 5h16v14H4z"/><path d="M4 13h4.5l1.5 2h4l1.5-2H20"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6.5 7l.8 13h9.4l.8-13M10 11v5.5M14 11v5.5"/>',
    shield: '<path d="M12 3 4.5 6v5.2c0 4.4 3.1 8.3 7.5 9.6 4.4-1.3 7.5-5.2 7.5-9.6V6L12 3Z"/><path d="m9 12 2.1 2.1L15.2 10"/>',
    spark: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z"/>',
    lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/>',
    chart: '<path d="M4 20V4M4 20h16"/><path d="M8 16v-4M12 16V8M16 16v-6"/>',
  };

  App.icon = (name, cls) => {
    const body = ICONS[name] || ICONS.info;
    return `<svg${cls ? ` class="${cls}"` : ''} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  };

  // ---------------------------------------------------------------------
  // Analytics — mirrors src/analytics.js so the target slider can update live
  // ---------------------------------------------------------------------
  const TARGET_MIN = 50;
  const TARGET_MAX = 95;
  App.TARGET_MIN = TARGET_MIN;
  App.TARGET_MAX = TARGET_MAX;

  const round2 = (value) => {
    if (!Number.isFinite(value)) return 0;
    return Math.round((value + Number.EPSILON) * 100) / 100;
  };
  const clampTarget = (target) => {
    const n = Number(target);
    if (!Number.isFinite(n)) return 75;
    return Math.min(TARGET_MAX, Math.max(TARGET_MIN, n));
  };
  const percent = (attended, held) => {
    const a = Number(attended) || 0;
    const h = Number(held) || 0;
    if (h <= 0) return 0;
    return round2((a / h) * 100);
  };
  const canSkip = (attended, held, target) => {
    const a = Math.max(0, Number(attended) || 0);
    const h = Math.max(0, Number(held) || 0);
    const t = clampTarget(target);
    if (h <= 0) return null;
    if (a * 100 < t * h) return 0;
    return Math.max(0, Math.floor((a * 100) / t - h + 1e-9));
  };
  const mustAttend = (attended, held, target) => {
    const a = Math.max(0, Number(attended) || 0);
    const h = Math.max(0, Number(held) || 0);
    const t = clampTarget(target);
    if (h <= 0) return null;
    if (a * 100 >= t * h) return 0;
    if (t >= 100) return null;
    const needed = (t * h - 100 * a) / (100 - t);
    return Math.max(0, Math.ceil(needed - 1e-9));
  };
  const statusFor = (value, target) => {
    const t = clampTarget(target);
    const v = Number(value) || 0;
    if (v >= t) return 'safe';
    if (v >= t - 10) return 'warning';
    return 'critical';
  };
  const advise = (attended, held, target) => {
    const a = Number(attended) || 0;
    const h = Number(held) || 0;
    const t = clampTarget(target);
    if (h <= 0) {
      return { status: 'neutral', canSkip: null, mustAttend: null, text: 'No classes recorded yet', short: 'No data' };
    }
    const p = percent(a, h);
    if (p >= t) {
      const skips = canSkip(a, h, t);
      if (skips > 0) {
        return {
          status: 'safe',
          canSkip: skips,
          mustAttend: 0,
          text: `Can skip ${skips} class${skips === 1 ? '' : 'es'} and stay above ${t}%`,
          short: `Skip ${skips}`,
        };
      }
      // Above target but with no buffer left: one more absence drops below target.
      const onTheLine = Math.abs(p - t) < 0.005;
      return {
        status: 'safe',
        canSkip: 0,
        mustAttend: 0,
        text: onTheLine
          ? `On the ${t}% line — don't skip the next class`
          : `No skips left — the next class keeps you above ${t}%`,
        short: onTheLine ? 'At the line' : 'No skips',
      };
    }
    const need = mustAttend(a, h, t);
    if (need === null) {
      return { status: 'critical', canSkip: 0, mustAttend: null, text: `${t}% is out of reach this semester`, short: 'Out of reach' };
    }
    return {
      status: statusFor(p, t),
      canSkip: 0,
      mustAttend: need,
      text: `Attend ${need} more class${need === 1 ? '' : 'es'} to reach ${t}%`,
      short: `Attend ${need}`,
    };
  };

  App.computeSummary = (data, rawTarget) => {
    const t = clampTarget(rawTarget);
    const source = data && typeof data === 'object' ? data : {};
    const subjects = (Array.isArray(source.subjects) ? source.subjects : [])
      .filter((s) => s && typeof s === 'object')
      .map((s) => {
        const held = Math.max(0, Number(s.held) || 0);
        const attended = Math.max(0, Math.min(held, Number(s.attended) || 0));
        const p = percent(attended, held);
        const a = advise(attended, held, t);
        return {
          ...s,
          subject: s.subject || 'Untitled subject',
          held,
          attended,
          absent: Math.max(0, held - attended),
          percentage: p,
          status: held === 0 ? 'neutral' : a.status,
          canSkip: a.canSkip,
          mustAttend: a.mustAttend,
          advice: a.text,
          adviceShort: a.short,
        };
      });

    const summedHeld = subjects.reduce((sum, s) => sum + s.held, 0);
    const summedAttended = subjects.reduce((sum, s) => sum + s.attended, 0);
    // Current-semester subject rows beat the portal's "include other subjects"
    // TOTAL row, which can fold in past-semester counts.
    let held = subjects.length > 0 && summedHeld > 0
      ? summedHeld
      : Number(source.overall && source.overall.held) || 0;
    let attended = subjects.length > 0 && summedHeld > 0
      ? summedAttended
      : Number(source.overall && source.overall.attended) || 0;
    if (held > 0 && subjects.length > 0 && attended > held) attended = held;

    const p = percent(attended, held);
    const a = advise(attended, held, t);
    const hasAttendance = held > 0;
    const overall = {
      held,
      attended,
      absent: Math.max(0, held - attended),
      percentage: p,
      target: t,
      status: hasAttendance ? a.status : 'neutral',
      advice: hasAttendance ? a.text : 'Attendance report not available yet',
      adviceShort: hasAttendance ? a.short : 'No data',
      canSkip: hasAttendance ? a.canSkip : null,
      mustAttend: hasAttendance ? a.mustAttend : null,
    };
    const atRisk = subjects.filter((s) => s.held > 0 && s.percentage < t);
    const marks = source.marks || {};
    const semesters = Array.isArray(marks.semesters) ? marks.semesters : [];
    const courses = semesters.flatMap((sem) => (Array.isArray(sem.courses) ? sem.courses : []));
    const failed = courses.filter((c) => /^f$|^ra$|^fail/i.test(String(c.result || '').trim())).length;
    const passed = courses.filter((c) => ['P', 'PASS', 'PASSED'].includes(String(c.result || '').trim().toUpperCase())).length;
    const creditsEarned = courses.reduce((sum, c) => {
      const isFail = /^f$|^ra$|^fail/i.test(String(c.result || '').trim());
      return sum + (isFail ? 0 : Number(c.credits) || 0);
    }, 0);

    return {
      target: t,
      overall,
      subjects,
      stats: {
        hasAttendance,
        totalSubjects: subjects.length,
        atRiskCount: atRisk.length,
        safeCount: subjects.length - atRisk.length,
        atRiskSubjects: atRisk.map((s) => s.subject),
        classesHeld: held,
        classesAttended: attended,
        classesMissed: Math.max(0, held - attended),
        marks: {
          hasMarks: semesters.length > 0 || courses.length > 0,
          semesters: semesters.length,
          totalCourses: courses.length,
          passed,
          failed,
          creditsEarned,
          cgpa: marks.cgpa || (source.profile && source.profile.cgpa) || null,
        },
      },
    };
  };

  // ---------------------------------------------------------------------
  // Live today/yesterday phases between server syncs
  // ---------------------------------------------------------------------
  const pad2 = (n) => String(n).padStart(2, '0');

  /** Current wall clock in Asia/Kolkata (IST = UTC+5:30, no DST). */
  App.istNow = (when = new Date()) => {
    const t = new Date(new Date(when).getTime() + 330 * 60000);
    const date = `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
    const hour = t.getUTCHours();
    const minute = t.getUTCMinutes();
    return { date, minutes: hour * 60 + minute, time: `${pad2(hour)}:${pad2(minute)}` };
  };

  /**
   * Re-phase a server-computed todayView using the browser clock (IST) so
   * UPCOMING → IN PROGRESS → NOT MARKED transitions happen on time between
   * server refreshes. Counts stay those the server calculated.
   */
  App.todayTimePatch = (view, when = new Date()) => {
    if (!view || !view.available || !Array.isArray(view.classes)) return view;
    const clock = App.istNow(when);
    if (view.date !== clock.date) return view;
    let changed = false;
    const classes = view.classes.map((c) => {
      const start = Number(c.startMin);
      const end = Number(c.endMin);
      if (c.startMin == null || c.endMin == null || !Number.isFinite(start) || !Number.isFinite(end)) return c;
      if (c.status === 'upcoming' && clock.minutes >= start && clock.minutes < end) {
        changed = true;
        return { ...c, status: 'ongoing', label: 'IN PROGRESS' };
      }
      if ((c.status === 'upcoming' || c.status === 'ongoing') && clock.minutes >= end) {
        changed = true;
        return { ...c, status: 'unmarked', label: view.hasData ? 'NOT MARKED' : 'AWAITING DATA' };
      }
      return c;
    });
    if (!changed && view.nowTime === clock.time) return view;
    const summary = { ...(view.summary || {}) };
    let present = 0;
    let absent = 0;
    let ongoing = 0;
    let upcoming = 0;
    let unmarked = 0;
    for (const c of classes) {
      if (c.status === 'present') present += 1;
      else if (c.status === 'absent') absent += 1;
      else if (c.status === 'ongoing') ongoing += 1;
      else if (c.status === 'upcoming') upcoming += 1;
      else unmarked += 1;
    }
    summary.present = present;
    summary.absent = absent;
    summary.ongoing = ongoing;
    summary.upcoming = upcoming;
    summary.unmarked = unmarked;
    summary.held = present + absent;
    summary.credited = summary.held;
    summary.percentage = summary.held > 0 ? Math.round((present / summary.held) * 10000) / 100 : null;
    summary.total = classes.length;
    return { ...view, classes, summary, nowTime: clock.time, nowMinutes: clock.minutes };
  };

  /** Return a shallow snapshot copy whose todayView is re-phased to now. */
  App.decorateToday = (snapshot) => {
    if (!snapshot || !snapshot.todayView) return snapshot;
    return { ...snapshot, todayView: App.todayTimePatch(snapshot.todayView) };
  };

  // ---------------------------------------------------------------------
  // Shared client state
  // ---------------------------------------------------------------------
  App.state = {
    view: 'login',
    tab: App.storageGet('aus-tab') || 'overview',
    roll: null,
    isDemo: false,
    snapshot: null,
    history: [],
    settings: { target: 75 },
    accounts: [],
    scheduler: {},
    selfHeal: { enabled: false, credentialStored: false, sessionStored: false },
    authIssue: null,
    capabilities: { hosted: false, relayOnly: false },
    chrome: null,
    busy: null, // null | 'login' | 'refresh' | 'demo' | 'reauth' | 'target' | 'auto' | 'remove' | 'account'
    previewTarget: null,
    serverDown: false,
    modalOpen: false,
  };

  App.isBusy = () => Boolean(App.state.busy);
  App.effectiveTarget = () => {
    const s = App.state;
    return s.previewTarget != null ? s.previewTarget : Number(s.settings && s.settings.target) || 75;
  };

  // ---------------------------------------------------------------------
  // API wrapper with friendly errors
  // ---------------------------------------------------------------------
  // Only the explicitly local dev server should mention `npm start`; hosted
  // and static-demo visitors get a copy that describes their own connection.
  App.isLocalTracker = () => {
    const host = String((window.location && window.location.hostname) || '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  };

  async function apiOnce(path, options, method) {
    const opts = { method, headers: { Accept: 'application/json', 'X-AUS-Visitor': App.visitorHeader() } };
    if (options.body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
    }
    const isSyncCall = /^\/api\/(sync|refresh)\b/.test(path);
    // Sync requests must outlast the server's own bounded SYNC_TIMEOUT (48 s
    // by default, or whatever the hosted instance advertises in capabilities)
    // so every device receives the stable JSON error instead of one browser
    // aborting early with a device-side TIMEOUT. Before capabilities are known
    // (for example the static Pages demo forwarding its first live sign-in),
    // keep a generous fallback; the server always bounds the real wait.
    const DEFAULT_SYNC_TIMEOUT_MS = 180000;
    const serverSyncMs = Number(App.state && App.state.capabilities && App.state.capabilities.syncRequestTimeoutMs);
    const syncBudgetMs =
      Number.isFinite(serverSyncMs) && serverSyncMs > 0 ? serverSyncMs + 5000 : DEFAULT_SYNC_TIMEOUT_MS;
    const timeoutMs = options.timeoutMs || (isSyncCall ? syncBudgetMs : 20000);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    opts.signal = controller.signal;
    let response;
    try {
      response = await fetch(path, opts);
    } catch (err) {
      clearTimeout(timeout);
      if (err && err.name === 'AbortError') {
        throw {
          code: 'TIMEOUT',
          message: isSyncCall
            ? 'The tracker did not finish syncing in time.'
            : 'The tracker took too long to respond.',
          hint: 'The portal may be slow right now. Wait a moment and try again.',
        };
      }
      throw {
        code: 'NETWORK',
        message: 'Could not reach the tracker server.',
        hint: App.isLocalTracker()
          ? 'Make sure "npm start" is still running in the terminal, then refresh this page.'
          : 'Check your internet connection and make sure the tracker is online, then refresh this page.',
      };
    }
    clearTimeout(timeout);
    let payload = null;
    try {
      payload = await response.json();
    } catch (_) {}
    if (!response.ok || (payload && payload.ok === false)) {
      const err = (payload && payload.error) || {};
      throw {
        code: err.code || `HTTP_${response.status}`,
        message: err.message || `Request failed (HTTP ${response.status}).`,
        hint: err.hint || '',
        portalMessage: err.portalMessage || '',
        status: response.status,
        authIssue: (payload && payload.authIssue) || null,
      };
    }
    return payload || {};
  }

  // Transport failures and gateway errors are worth a short retry on
  // idempotent reads (initial state / polling): a sleeping hosted backend or
  // a momentary network/CORS/proxy blip should not strand a device on the
  // connection-error screen. POSTs are never retried automatically.
  App.isTransientApiError = (err) => {
    const code = err && err.code;
    return (
      code === 'NETWORK' ||
      code === 'TIMEOUT' ||
      code === 'BACKEND_UNREACHABLE' ||
      code === 'HTTP_502' ||
      code === 'HTTP_503' ||
      code === 'HTTP_504'
    );
  };

  App.api = async (path, options = {}) => {
    const method = String(options.method || 'GET').toUpperCase();
    const retries = Math.max(0, Math.min(4, Math.floor(Number(options.retries) || 0)));
    const maxAttempts = 1 + retries;
    const retryDelayMs = Math.max(0, Number(options.retryDelayMs) || 900);
    const idempotent = method === 'GET' || method === 'HEAD';
    let attempt = 0;
    for (;;) {
      try {
        return await apiOnce(path, options, method);
      } catch (err) {
        attempt += 1;
        if (attempt >= maxAttempts || !idempotent || !App.isTransientApiError(err)) throw err;
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
      }
    }
  };

  App.friendlyErrorTitle = (code) => {
    switch (code) {
      case 'INVALID_CREDENTIALS': return 'Those credentials did not work';
      case 'SESSION_EXPIRED': return 'Session expired';
      case 'TURNSTILE_TIMEOUT': return 'Verification needed to sign in';
      case 'LOGIN_TIMEOUT': return 'Sign-in took too long';
      case 'PORTAL_UNREACHABLE': return 'Portal unreachable';
      case 'PORTAL_FORBIDDEN': return 'Portal refused the request';
      case 'PORTAL_ERROR': return 'Portal request failed';
      case 'SCRAPE_FAILED': return 'Portal data could not be read';
      case 'CHROME_NOT_FOUND': return 'Chrome was not found';
      case 'CHROME_LAUNCH_FAILED': return 'Browser could not start';
      case 'BAD_REQUEST': return 'Check the details';
      case 'NETWORK': return 'Tracker server is not responding';
      case 'TIMEOUT':
      case 'SYNC_TIMEOUT': return 'Sync took too long';
      case 'NOT_FOUND': return 'Account not found';
      case 'NO_BACKEND': return 'Backend is not connected';
      case 'DEMO_ONLY': return 'Read-only demo';
      case 'UNAUTHORIZED': return 'Tracker password required';
      case 'BACKEND_UNREACHABLE': return 'Backend is unreachable';
      case 'CORS_ORIGIN': return 'Backend blocked this page';
      case 'LOGIN_BUSY': return 'Another sign-in is already running';
      case 'INTERNAL_ERROR': return 'Tracker server error';
      default: return 'Request failed';
    }
  };

  App.errorText = (err) => {
    const parts = [err && err.message ? err.message : 'Something went wrong.'];
    if (err && err.portalMessage) parts.push(`Portal said: “${err.portalMessage}”`);
    if (err && err.hint) parts.push(err.hint);
    return parts.filter(Boolean).join(' ');
  };
})();
