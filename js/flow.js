/* AUS Tracker — flows: dashboard rendering, login, demo, sync, re-auth, scheduler UI. */
(function () {
  'use strict';

  const App = window.AUS;
  const { $, $$, esc } = App;
  const state = App.state;
  let targetSeq = 0;
  let progressTimers = [];

  function els() {
    return App.els;
  }

  // ---------------------------------------------------------------------
  // State hydration
  // ---------------------------------------------------------------------
  App.hydrateFromState = function hydrateFromState(res) {
    state.accounts = Array.isArray(res.accounts) ? res.accounts : [];
    state.settings = res.settings || state.settings || { target: 75 };
    state.scheduler = res.scheduler || {};
    state.chrome = res.chrome || null;
    state.snapshot = res.snapshot || null;
    // Light polls omit history; keep the last full history in that case.
    if (Array.isArray(res.history)) state.history = res.history;
    state.roll = res.roll || null;
    state.isDemo = Boolean(res.isDemo);
  };

  function applySyncPayload(data, { demo = false } = {}) {
    if (data.settings) state.settings = data.settings;
    if (data.scheduler) state.scheduler = data.scheduler;
    if (data.snapshot) {
      state.snapshot = data.snapshot;
      state.history = Array.isArray(data.history) ? data.history : [];
      state.isDemo = Boolean(demo);
      state.roll = demo ? 'demo' : (data.account && data.account.roll) || state.roll;
      state.previewTarget = null;
    }
  }

  // ---------------------------------------------------------------------
  // Topbar + views
  // ---------------------------------------------------------------------
  App.renderTopbar = function renderTopbar() {
    const e = els();
    const show = state.view === 'dashboard' && Boolean(state.snapshot);
    e.topAccount.hidden = !show;
    if (show) {
      const p = state.snapshot.profile || {};
      e.topAccountName.textContent = state.isDemo
        ? 'DEMO MODE'
        : state.roll || p.rollNumber || 'AUS ACCOUNT';
    }
  };

  App.showLogin = function showLogin() {
    state.view = 'login';
    els().viewLogin.hidden = false;
    els().viewDashboard.hidden = true;
    App.renderTopbar();
    App.renderSaved();
    App.renderConn();
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  App.showDashboard = function showDashboard() {
    if (!state.snapshot) {
      App.showLogin();
      return;
    }
    state.view = 'dashboard';
    els().viewLogin.hidden = true;
    els().viewDashboard.hidden = false;
    App.renderDashboard();
    App.renderTopbar();
    window.scrollTo({ top: 0, behavior: 'auto' });
    setTimeout(() => {
      const h = els().dashGreeting;
      if (h) {
        h.setAttribute('tabindex', '-1');
        h.focus({ preventScroll: true });
      }
    }, 40);
  };

  // ---------------------------------------------------------------------
  // Tabs
  // ---------------------------------------------------------------------
  App.activateTab = function activateTab(tab, { focus = false } = {}) {
    const valid = ['overview', 'attendance', 'today', 'timetable', 'marks'];
    const next = valid.includes(tab) ? tab : 'overview';
    state.tab = next;
    App.storageSet('aus-tab', next);
    $$('.tab', els().dashTabs).forEach((btn) => {
      const active = btn.dataset.tab === next;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
      if (focus && active) btn.focus();
    });
    $$('.panel', els().viewDashboard).forEach((panel) => {
      const active = panel.dataset.panel === next;
      panel.classList.toggle('is-active', active);
      panel.hidden = !active;
    });
  };

  // ---------------------------------------------------------------------
  // Dashboard rendering
  // ---------------------------------------------------------------------
  function renderHero(snap, summary) {
    const e = els();
    const has = summary.stats.hasAttendance;
    const o = summary.overall;
    e.heroPercent.textContent = has ? App.fmtNum(o.percentage) : '--';
    e.heroCaption.textContent = has ? 'OVERALL · ALL SUBJECTS' : 'ATTENDANCE REPORT PENDING';
    e.heroAdvice.textContent = has ? `${o.advice}.` : 'No attendance report yet — profile and marks still sync.';
    e.heroAdvice.className = `hero-advice st-${has ? o.status : 'neutral'}`;
    e.heroMeterFill.style.width = `${has ? Math.max(0, Math.min(100, o.percentage)) : 0}%`;
    e.heroMeterTarget.style.left = `${summary.target}%`;
    e.heroLegendCounts.textContent = has ? `${o.attended} / ${o.held} classes attended` : 'Attendance report pending';
    e.heroLegendTarget.textContent = `TARGET ${summary.target}%`;

    App.prepareButton(e.refreshBtn);
    e.refreshBtn.querySelector('.btn-label').textContent = snap.demo ? 'REFRESH DEMO' : 'SYNC NOW';
    App.prepareButton(e.heroDemoBtn);
    e.heroDemoBtn.querySelector('.btn-label').textContent = 'DEMO';
    e.heroDemoBtn.hidden = Boolean(snap.demo);

    const p = snap.profile || {};
    e.heroAvatar.textContent = App.initials(p.name, snap.demo ? p.rollNumber : state.roll);
    e.heroAccountName.textContent = App.displayName(p.name) || (snap.demo ? 'Demo student' : 'AUS student');
    const metaParts = [];
    if (snap.demo) metaParts.push(`Demo roll ${p.rollNumber || '—'}`);
    else metaParts.push(state.roll || p.rollNumber || '—');
    if (p.branch || p.course) metaParts.push(p.branch || p.course);
    if (p.semester) metaParts.push(p.semester);
    e.heroAccountMeta.textContent = metaParts.join(' · ');
    e.heroAccountMeta.title = metaParts.join(' · ');

    const sourceLabel = snap.demo
      ? 'DEMO DATA'
      : snap.source === 'portal-live'
        ? 'LIVE PORTAL'
        : snap.source === 'portal-cached'
          ? 'CACHED REPORT'
          : snap.source === 'portal-partial'
            ? 'PARTIAL SYNC'
            : 'SYNCED';
    const stampParts = [];
    if (snap.attendanceCarriedFrom) stampParts.push(`Attendance cached ${App.formatRelative(snap.attendanceCarriedFrom)}`);
    if (snap.syncedAt) stampParts.push(`${sourceLabel} · synced ${App.formatRelative(snap.syncedAt)}`);
    else stampParts.push(sourceLabel);
    e.heroStamp.textContent = stampParts.join(' · ');
  }

  function renderHead(snap, summary) {
    const e = els();
    const istDate = snap.todayView && snap.todayView.date;
    e.dashDateEyebrow.textContent = (App.formatLongDate(istDate || new Date()) || '').toUpperCase() || 'DASHBOARD';
    const p = snap.profile || {};
    const first = App.displayName(p.name).split(/\s+/)[0] || '';
    const hour = App.istHour();
    const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    e.dashGreeting.textContent = first ? `${greet}, ${first}` : greet;
    const meta = [];
    if (state.isDemo) meta.push(`Demo roll ${p.rollNumber || '—'}`);
    else if (state.roll || p.rollNumber) meta.push(state.roll || p.rollNumber);
    if (p.course || p.branch) meta.push([p.course, p.branch].filter(Boolean).join(' · '));
    if (p.semester) meta.push(p.semester);
    e.dashMeta.innerHTML = meta.map((m) => `<span>${esc(m)}</span>`).join('<span class="sep">/</span>');

    const badges = [];
    if (snap.demo) {
      badges.push('<span class="badge badge-accent">DEMO DATA</span>');
    } else if (snap.source === 'portal-live') {
      badges.push('<span class="badge badge-good">LIVE PORTAL</span>');
    } else if (snap.source === 'portal-cached') {
      badges.push('<span class="badge badge-warn">CACHED REPORT</span>');
    } else if (snap.source === 'portal-partial') {
      badges.push('<span class="badge badge-warn">PARTIAL SYNC</span>');
    }
    if (snap.attendanceCarriedFrom && !snap.demo) {
      badges.push('<span class="badge badge-warn">LAST KNOWN ATTENDANCE</span>');
    } else if (!summary.stats.hasAttendance && !snap.demo) {
      badges.push('<span class="badge badge-warn">REPORT PENDING</span>');
    }
    const sched = state.scheduler || {};
    if (!snap.demo && sched.active && sched.roll === state.roll) {
      badges.push('<span class="badge badge-good">AUTO-SYNC ON</span>');
    }
    e.dashBadges.innerHTML = badges.join('');

    const warnings = Array.isArray(snap.warnings) ? snap.warnings.filter(Boolean) : [];
    if (warnings.length) {
      e.warnBanner.hidden = false;
      e.warnTitle.textContent = !summary.stats.hasAttendance ? 'Attendance report is not available yet' : 'Sync note';
      e.warnText.textContent = warnings.join(' ');
    } else {
      e.warnBanner.hidden = true;
      e.warnText.textContent = '';
    }
  }

  function renderStats(snap, summary) {
    const e = els();
    const has = summary.stats.hasAttendance;
    const o = summary.overall;
    const ms = summary.stats.marks;

    e.statAttended.textContent = has ? String(o.attended) : '—';
    e.statAttended.className = `stat-value ${has && o.percentage >= summary.target ? 'is-good' : ''}`.trim();
    e.statAttendedSub.textContent = has ? `of ${o.held} classes held` : 'awaiting report';

    e.statMissed.textContent = has ? String(o.absent) : '—';
    e.statMissed.className = `stat-value ${has && o.absent > 0 ? (o.percentage < summary.target ? 'is-bad' : 'is-warn') : ''}`.trim();
    if (!has) e.statMissedSub.textContent = 'awaiting report';
    else if (o.canSkip > 0) e.statMissedSub.textContent = `buffer: ${o.canSkip} skipped allowed`;
    else if (o.percentage >= summary.target) e.statMissedSub.textContent = 'right on the line — no buffer';
    else e.statMissedSub.textContent = 'below target — attend the next one';

    e.statRisk.textContent = has ? String(summary.stats.atRiskCount) : '—';
    e.statRisk.className = `stat-value ${has ? (summary.stats.atRiskCount > 0 ? 'is-bad' : 'is-good') : ''}`.trim();
    e.statRiskSub.textContent = has ? `of ${summary.stats.totalSubjects} subject${summary.stats.totalSubjects === 1 ? '' : 's'} below ${summary.target}%` : 'awaiting report';

    e.statCgpa.textContent = ms.cgpa || '—';
    e.statCgpa.className = 'stat-value';
    e.statCgpaSub.textContent = ms.semesters ? `${ms.semesters} semester${ms.semesters === 1 ? '' : 's'} on record` : 'marks not loaded yet';
  }

  function bindCalculator() {
    const root = els().panelOverview;
    const range = $('#targetRange', root);
    if (range) {
      range.addEventListener('input', () => {
        const t = Number(range.value);
        state.previewTarget = t;
        applyTargetPreview(t);
      });
      range.addEventListener('change', () => {
        commitTarget(Number(range.value));
      });
    }
    const applyBtn = $('#applyTargetBtn', root);
    if (applyBtn) {
      applyBtn.addEventListener('click', () => {
        commitTarget(Number(range ? range.value : App.effectiveTarget()));
      });
    }
    $$('.range-preset', root).forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = Number(btn.dataset.target);
        state.previewTarget = t;
        const r = $('#targetRange', root);
        if (r) r.value = String(t);
        applyTargetPreview(t);
        commitTarget(t);
      });
    });
  }

  App.renderDashboard = function renderDashboard() {
    if (!state.snapshot) {
      App.showLogin();
      return;
    }
    const e = els();
    const snap = App.decorateToday(state.snapshot);
    const summary = App.computeSummary(snap, App.effectiveTarget());
    state.summary = summary;

    renderHero(snap, summary);
    renderHead(snap, summary);
    renderStats(snap, summary);
    e.tabCountSubjects.textContent = String(summary.subjects.length);

    e.panelOverview.innerHTML = App.overviewHtml(snap, summary);
    e.panelAttendance.innerHTML = App.attendanceHtml(snap, summary);
    e.panelToday.innerHTML = App.todayHtml(snap, summary);
    e.panelTimetable.innerHTML = App.timetableHtml(snap);
    e.panelMarks.innerHTML = App.marksHtml(snap, summary);
    bindCalculator();
    App.renderSchedulerUI();
    App.activateTab(state.tab);
  };

  // ---------------------------------------------------------------------
  // Target planner
  // ---------------------------------------------------------------------
  function applyTargetPreview(target) {
    const t = Math.round(Number(target));
    const summary = App.computeSummary(state.snapshot, t);
    const root = els().panelOverview;
    const badge = $('#calcTargetBadge', root);
    if (badge) badge.textContent = `${t}%`;
    const range = $('#targetRange', root);
    if (range) range.style.setProperty('--range-pct', `${((t - App.TARGET_MIN) / (App.TARGET_MAX - App.TARGET_MIN)) * 100}%`);
    $$('.range-preset', root).forEach((b) => b.classList.toggle('is-active', Number(b.dataset.target) === t));
    const grid = $('#calcGrid', root);
    if (grid) grid.innerHTML = App.calcGridHtml(summary);
    const msg = $('#calcMsg', root);
    if (msg) msg.innerHTML = App.calcMsgHtml(summary);
    const risk = $('#riskBody', root);
    if (risk) risk.innerHTML = App.riskBodyHtml(summary);
    const riskSub = $('#riskSub', root);
    if (riskSub) riskSub.textContent = `Subjects under ${t}% right now, lowest first.`;
  }
  App.applyTargetPreview = applyTargetPreview;

  async function commitTarget(target) {
    const t = Math.min(App.TARGET_MAX, Math.max(App.TARGET_MIN, Math.round(Number(target))));
    const seq = ++targetSeq;
    try {
      const data = await App.api('/api/settings', { method: 'POST', body: { target: t } });
      if (seq !== targetSeq) return;
      state.settings = data.settings || { target: t };
      if (data.snapshot && (!data.roll || data.roll === state.roll)) {
        state.snapshot = data.snapshot;
        state.history = Array.isArray(data.history) ? data.history : state.history;
      }
      state.previewTarget = null;
      if (state.view === 'dashboard') App.renderDashboard();
    } catch (err) {
      if (seq !== targetSeq) return;
      state.previewTarget = null;
      if (state.view === 'dashboard') App.renderDashboard();
      App.toastApiError(err, 'Could not save target');
    }
  }

  // ---------------------------------------------------------------------
  // Auto-sync UI
  // ---------------------------------------------------------------------
  function formatDuration(ms) {
    if (ms <= 30000) return 'in <1m';
    const mins = Math.ceil(ms / 60000);
    if (mins < 60) return `in ${mins}m`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `in ${h}h ${m}m` : `in ${h}h`;
  }

  App.isSessionExpired = function isSessionExpired() {
    const sched = state.scheduler || {};
    if (state.isDemo) return false;
    if (sched.reason !== 'session_expired') return false;
    return !sched.roll || sched.roll === state.roll;
  };

  App.renderSchedulerUI = function renderSchedulerUI() {
    const e = els();
    if (!e.autoToggle) return;
    const sched = state.scheduler || {};
    const activeHere = Boolean(sched.active && sched.roll === state.roll && !state.isDemo);
    const expired = App.isSessionExpired();
    e.autoToggle.setAttribute('aria-checked', activeHere ? 'true' : 'false');
    e.autoToggle.disabled = state.isDemo || !state.snapshot || Boolean(state.busy);
    e.autoToggle.setAttribute('aria-label', activeHere ? 'Turn automatic sync off' : 'Turn automatic sync on');

    let sub = 'Off — sync when you want';
    if (state.isDemo) sub = 'Not available in demo mode';
    else if (activeHere) {
      if (sched.running) sub = 'Syncing now…';
      else if (sched.nextRunAt) {
        const when = formatDuration(Date.parse(sched.nextRunAt) - Date.now());
        if (sched.nextKind === 'class-end') sub = `After every class · next ${when}`;
        else if (sched.nextKind === 'interval') sub = `After every class · next check ${when}`;
        else sub = `Every ${sched.intervalHours}h · next ${when}`;
      } else sub = `After every class while the tracker runs (fallback ${sched.intervalHours}h)`;
    } else if (sched.active && sched.roll && sched.roll !== state.roll) {
      sub = `On for ${sched.roll} — turn on to switch to this account`;
    } else if (expired) {
      sub = 'Paused — portal session expired';
    }
    e.autoSub.textContent = sub;

    e.sessionBanner.hidden = !expired;
    e.heroReauthBtn.hidden = !expired;
    if (expired) {
      const who = sched.roll || state.roll || 'this account';
      e.sessionBannerText.textContent = `The AUS portal session for ${who} expired, so automatic checks are paused. Sign in once more to resume.`;
    }
  };

  async function toggleAuto() {
    if (App.isBusy() || state.isDemo || !state.snapshot) return;
    const sched = state.scheduler || {};
    const stop = Boolean(sched.active && sched.roll === state.roll);
    state.busy = 'auto';
    App.renderConn();
    App.renderSchedulerUI();
    try {
      const data = await App.api(stop ? '/api/schedule/stop' : '/api/schedule/start', {
        method: 'POST',
        body: stop ? {} : { rollNumber: state.roll, intervalHours: sched.intervalHours || 6 },
      });
      state.scheduler = data.scheduler || {};
      App.renderDashboard();
      if (stop) App.toast('info', 'Auto-sync paused', 'The tracker will no longer refresh in the background.');
      else App.toast('success', 'Auto-sync on', `The tracker checks the portal right after every class ends (fallback every ${state.scheduler.intervalHours}h).`);
    } catch (err) {
      App.toastApiError(err, 'Could not update auto-sync');
    } finally {
      state.busy = null;
      App.renderConn();
      App.renderSchedulerUI();
    }
  }
  App.toggleAuto = toggleAuto;

  // ---------------------------------------------------------------------
  // Saved accounts + health
  // ---------------------------------------------------------------------
  App.refreshAccounts = async function refreshAccounts() {
    try {
      const data = await App.api('/api/accounts');
      state.accounts = Array.isArray(data.accounts) ? data.accounts : [];
      App.renderSaved();
      App.renderTopbar();
    } catch (_) {}
    return state.accounts;
  };

  App.pollHealth = async function pollHealth() {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch('/api/health', { headers: { Accept: 'application/json' }, signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error('bad health');
      const health = await res.json();
      state.serverDown = false;
      state.chrome = health.chrome || null;
      // /api/health is a public boolean-only payload; keep the richer
      // scheduler details that came from /api/state and only sync `active`.
      const sched = health.scheduler;
      if (sched && typeof sched.active === 'boolean' && !App.isBusy()) {
        state.scheduler = { ...(state.scheduler || {}), active: sched.active };
        if (!sched.active) {
          state.scheduler.running = false;
          state.scheduler.nextRunAt = null;
          state.scheduler.nextKind = null;
          state.scheduler.nextLabel = null;
        }
      }
      if (state.view === 'dashboard' && state.snapshot) App.renderSchedulerUI();
    } catch (_) {
      state.serverDown = true;
    }
    App.renderConn();
  };

  /**
   * Refresh the current snapshot from /api/state without a portal sync. The
   * server recomputes todayView (clock phases, present/absent summary) and the
   * bunk plan for the current time and target on every request.
   */
  App.refreshState = async function refreshState() {
    if (App.isBusy() || state.view !== 'dashboard' || !state.snapshot || state.modalOpen) return false;
    if (state.previewTarget != null) return false;
    const active = document.activeElement;
    if (active && active.id === 'targetRange') return false;
    try {
      const query = [];
      if (state.roll) query.push(`roll=${encodeURIComponent(state.roll)}`);
      query.push('light=1');
      const res = await App.api(`/api/state?${query.join('&')}`);
      if (!res.snapshot || App.isBusy() || state.view !== 'dashboard' || state.modalOpen || state.previewTarget != null) return false;
      App.hydrateFromState(res);
      App.renderDashboard();
      App.renderTopbar();
      return true;
    } catch (_) {
      return false;
    }
  };

  App.openAccount = async function openAccount(roll) {
    if (App.isBusy()) return;
    state.busy = 'account';
    App.renderConn();
    try {
      const res = await App.api(`/api/state?roll=${encodeURIComponent(roll)}`);
      if (!res.snapshot) {
        App.toast('warn', 'Saved account has no snapshot', 'Remove it and connect again to create a fresh one.');
        return;
      }
      App.hydrateFromState(res);
      state.previewTarget = null;
      App.showDashboard();
      App.pollHealth();
    } catch (err) {
      App.toastApiError(err, 'Could not open account');
    } finally {
      state.busy = null;
      App.renderConn();
      if (state.view === 'dashboard') App.renderSchedulerUI();
    }
  };

  // ---------------------------------------------------------------------
  // Login flow
  // ---------------------------------------------------------------------
  function clearProgressTimers() {
    progressTimers.forEach((t) => clearTimeout(t));
    progressTimers = [];
  }

  function startLoginBusy(hasPassword) {
    const e = els();
    state.busy = 'login';
    App.renderConn();
    App.hideLoginError();
    e.loginBtn.classList.add('is-loading');
    e.loginBtn.disabled = true;
    e.loginBtn.setAttribute('aria-busy', 'true');
    e.demoBtn.disabled = true;
    e.loginRoll.disabled = true;
    e.loginPass.disabled = true;
    e.loginProgress.hidden = false;
    e.progressBar.style.width = '8%';
    const stages = hasPassword
      ? [
          [0, 8, 'Opening a private Chrome window…'],
          [1800, 26, 'Loading the AUS portal login page…'],
          [6000, 50, 'Clearing the Cloudflare Turnstile check…'],
          [13000, 76, 'Signing in to ECAP and reading attendance…'],
          [23000, 92, 'Still working — the portal is responding slowly…'],
        ]
      : [
          [0, 8, 'Checking the open AUS browser session…'],
          [1500, 34, 'Reading attendance, profile and marks from ECAP…'],
          [7000, 70, 'Still reading — the portal is responding slowly…'],
          [16000, 92, 'Almost there — waiting for the portal to finish…'],
        ];
    e.progressText.textContent = stages[0][2];
    progressTimers = stages.slice(1).map(([delay, pct, text]) =>
      setTimeout(() => {
        e.progressBar.style.width = `${pct}%`;
        e.progressText.textContent = text;
      }, delay)
    );
  }

  function stopLoginBusy() {
    const e = els();
    clearProgressTimers();
    state.busy = null;
    App.renderConn();
    e.loginBtn.classList.remove('is-loading');
    e.loginBtn.disabled = false;
    e.loginBtn.removeAttribute('aria-busy');
    e.demoBtn.disabled = false;
    e.loginRoll.disabled = false;
    e.loginPass.disabled = false;
    e.loginProgress.hidden = true;
  }

  // The password is optional: with the helper Chrome session already signed
  // in, a roll number alone is enough. The server answers SESSION_EXPIRED
  // when no live session exists and the password field is focused instead.
  function validateLoginForm(roll) {
    let ok = true;
    if (!roll) {
      App.setFieldError('roll', 'Enter your roll number.');
      ok = false;
    } else if (!/^[A-Z0-9]{4,20}$/.test(roll)) {
      App.setFieldError('roll', 'Use letters and numbers only, like 25B11DS144.');
      ok = false;
    } else {
      App.setFieldError('roll', '');
    }
    App.setFieldError('pass', '');
    if (!ok) els().loginRoll.focus();
    return ok;
  }

  App.submitLogin = async function submitLogin(event) {
    if (event) event.preventDefault();
    if (App.isBusy()) return;
    const e = els();
    const roll = App.normalizeRoll(e.loginRoll.value);
    e.loginRoll.value = roll;
    const pass = e.loginPass.value;
    if (!validateLoginForm(roll)) return;

    App.hideLoginError();
    startLoginBusy(Boolean(pass));
    try {
      const data = await App.api('/api/sync', { method: 'POST', body: { rollNumber: roll, password: pass } });
      stopLoginBusy();
      applySyncPayload(data, { demo: false });
      await App.refreshAccounts();
      e.loginPass.value = '';
      App.pollHealth();
      App.showDashboard();
      const sum = App.computeSummary(state.snapshot, state.settings.target);
      if (sum.stats.hasAttendance) {
        App.toast('success', 'Synced with ECAP', `${sum.overall.percentage}% overall · ${sum.overall.attended} of ${sum.overall.held} classes attended.`);
      } else {
        App.toast('warn', 'Connected — attendance report pending', 'Profile and marks were synced. The portal is not exposing the attendance report right now.');
      }
    } catch (err) {
      stopLoginBusy();
      App.showLoginError(err);
      if (err.code === 'INVALID_CREDENTIALS') {
        e.loginPass.focus();
        e.loginPass.select();
      } else if (err.code === 'SESSION_EXPIRED' && !pass) {
        // No live session to reuse — the password is now required.
        e.loginPass.focus();
      }
    }
    App.renderConn();
  };

  // ---------------------------------------------------------------------
  // Demo flow
  // ---------------------------------------------------------------------
  App.runDemo = async function runDemo(button) {
    if (App.isBusy()) return;
    const e = els();
    const onLogin = state.view === 'login';
    state.busy = 'demo';
    App.renderConn();
    App.setButtonLoading(button, true);
    if (onLogin) e.loginBtn.disabled = true;
    try {
      const data = await App.api('/api/demo', { method: 'POST' });
      applySyncPayload(data, { demo: true });
      state.roll = 'demo';
      state.isDemo = true;
      state.previewTarget = null;
      App.showDashboard();
      App.toast('info', 'Demo mode', 'These are sample numbers — nothing was sent to the AUS portal. Switch back any time from the saved accounts list.');
    } catch (err) {
      App.toastApiError(err, 'Could not open the demo');
    } finally {
      state.busy = null;
      App.setButtonLoading(button, false);
      e.loginBtn.disabled = false;
      App.renderConn();
      if (state.view === 'dashboard') App.renderSchedulerUI();
    }
  };

  // ---------------------------------------------------------------------
  // Refresh flow (uses the existing browser session; opens re-auth if expired)
  // ---------------------------------------------------------------------
  App.refreshNow = async function refreshNow() {
    if (App.isBusy() || !state.snapshot) return;
    const e = els();
    const demo = Boolean(state.isDemo);
    state.busy = 'refresh';
    App.renderConn();
    App.setButtonLoading(e.refreshBtn, true);
    if (e.heroDemoBtn) e.heroDemoBtn.disabled = true;
    if (e.heroReauthBtn) e.heroReauthBtn.disabled = true;
    App.renderSchedulerUI();
    let reauthError = null;
    try {
      const data = demo
        ? await App.api('/api/demo', { method: 'POST' })
        : await App.api('/api/refresh', { method: 'POST', body: { rollNumber: state.roll } });
      applySyncPayload(data, { demo });
      if (demo) state.roll = 'demo';
      else await App.refreshAccounts();
      App.pollHealth();
      App.renderDashboard();
      App.renderTopbar();
      if (demo) {
        App.toast('info', 'Demo refreshed', 'The sample snapshot was regenerated.');
      } else {
        const sum = App.computeSummary(state.snapshot, state.settings.target);
        if (sum.stats.hasAttendance) {
          App.toast('success', 'Attendance updated', `${sum.overall.percentage}% overall · ${sum.overall.attended} of ${sum.overall.held} classes attended.`);
        } else {
          App.toast('warn', 'Portal replied without attendance', 'Profile and marks were refreshed, but the attendance report is still unavailable.');
        }
      }
    } catch (err) {
      if (!demo && err.code === 'SESSION_EXPIRED') reauthError = err;
      else App.toastApiError(err, 'Sync failed');
    } finally {
      state.busy = null;
      App.setButtonLoading(e.refreshBtn, false);
      if (e.heroDemoBtn) e.heroDemoBtn.disabled = false;
      if (e.heroReauthBtn) e.heroReauthBtn.disabled = false;
      App.renderConn();
      if (state.view === 'dashboard') App.renderSchedulerUI();
    }
    if (reauthError) App.openReauthModal(reauthError);
  };

  // ---------------------------------------------------------------------
  // Re-auth modal
  // ---------------------------------------------------------------------
  App.openReauthModal = function openReauthModal(err) {
    const roll = state.roll || 'your account';
    App.openModal({
      eyebrow: 'SESSION EXPIRED',
      title: 'Reconnect your AUS account',
      html: `
        <p>${esc((err && err.message) || 'The AUS portal session has expired.')} Automatic checks are paused. Enter your ECAP password once and the tracker will sign in again.</p>
        <label class="modal-field" for="reauthPass">
          <span>ECAP PASSWORD FOR ${esc(String(roll).toUpperCase())}</span>
          <input id="reauthPass" type="password" autocomplete="current-password" maxlength="128" placeholder="Your ECAP password">
        </label>
        <p class="modal-error" id="reauthErr" hidden></p>`,
      actions: [
        { label: 'CANCEL', variant: 'outline', onClick: () => App.closeModal() },
        {
          label: 'RECONNECT',
          variant: 'primary',
          onClick: async (btn) => {
            const input = $('#reauthPass', els().modal);
            const errEl = $('#reauthErr', els().modal);
            if (!input) return;
            const pass = input.value;
            if (!pass) {
              if (errEl) {
                errEl.textContent = 'Enter your ECAP password.';
                errEl.hidden = false;
              }
              input.focus();
              return;
            }
            if (App.isBusy()) return;
            state.busy = 'reauth';
            App.renderConn();
            App.setButtonLoading(btn, true);
            if (errEl) errEl.hidden = true;
            try {
              const data = await App.api('/api/refresh', { method: 'POST', body: { rollNumber: state.roll, password: pass } });
              applySyncPayload(data, { demo: false });
              await App.refreshAccounts();
              App.closeModal();
              App.pollHealth();
              App.renderDashboard();
              App.renderTopbar();
              const sum = App.computeSummary(state.snapshot, state.settings.target);
              App.toast(
                'success',
                'Reconnected',
                sum.stats.hasAttendance
                  ? `Fresh data is in — ${sum.overall.percentage}% overall. Turn auto-sync back on if you want automatic checks.`
                  : 'Signed in again. The portal says the attendance report is not published right now.'
              );
            } catch (e2) {
              App.setButtonLoading(btn, false);
              if (errEl) {
                errEl.textContent = App.errorText(e2);
                errEl.hidden = false;
              }
            } finally {
              state.busy = null;
              App.renderConn();
              if (state.view === 'dashboard') App.renderSchedulerUI();
            }
          },
        },
      ],
    });
    setTimeout(() => {
      const input = $('#reauthPass', els().modal);
      if (input) input.focus();
    }, 50);
  };

  // Expose helpers used by main.js and SSE handling
  App._applySyncPayload = applySyncPayload;
  App._clearProgressTimers = clearProgressTimers;
  App._renderHero = renderHero;
})();
