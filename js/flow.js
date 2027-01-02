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
    state.selfHeal = res.selfHeal || { enabled: false, credentialStored: false, sessionStored: false };
    state.authIssue = res.authIssue || null;
    state.capabilities = res.capabilities || state.capabilities || { hosted: false, relayOnly: false };
    state.chrome = res.chrome || null;
    state.snapshot = res.snapshot || null;
    // Light polls omit history; keep the last full history in that case.
    if (Array.isArray(res.history)) state.history = res.history;
    state.roll = res.roll || null;
    state.isDemo = Boolean(res.isDemo);
    // A roll that returns a live snapshot was explicitly requested or opened
    // on this device, so it belongs in this browser's saved list.
    if (!state.isDemo && state.snapshot && App.isRoll(App.normalizeRoll(state.roll))) {
      App.rememberRoll(state.roll);
    }
  };

  function applySyncPayload(data, { demo = false } = {}) {
    if (Array.isArray(data.accounts)) state.accounts = data.accounts;
    if (data.settings) state.settings = data.settings;
    if (data.scheduler) state.scheduler = data.scheduler;
    if (data.selfHeal) state.selfHeal = data.selfHeal;
    if (data.authIssue !== undefined) state.authIssue = data.authIssue;
    else if (data.ok && data.snapshot) state.authIssue = null;
    if (demo || (data.ok && data.snapshot)) {
      // A successful sign-in or demo visit ends any remembered failed login.
      App.storageSet('aus-auth-focus-roll', '');
    }
    if (data.snapshot) {
      state.snapshot = data.snapshot;
      state.history = Array.isArray(data.history) ? data.history : [];
      state.isDemo = Boolean(demo);
      state.roll = demo ? 'demo' : (data.account && data.account.roll) || state.roll;
      state.previewTarget = null;
      if (!demo) {
        const roll = App.normalizeRoll((data.account && data.account.roll) || state.roll || '');
        if (App.isRoll(roll)) {
          App.setActiveRoll(roll);
          App.rememberRoll(roll);
        }
      }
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
      // Demo mode already shows a demo badge in the greeting; the top bar only
      // needs the exit button, not a second "DEMO MODE" label.
      e.topAccountName.textContent = state.isDemo ? '' : state.roll || p.rollNumber || 'AUS ACCOUNT';
      e.topAccountName.hidden = state.isDemo;
    } else {
      e.topAccountName.hidden = false;
    }
    if (e.switchBtn) e.switchBtn.textContent = state.isDemo && show ? 'EXIT DEMO' : 'SWITCH';
  };

  App.showLogin = function showLogin() {
    state.view = 'login';
    els().viewLogin.hidden = false;
    els().viewDashboard.hidden = true;
    App.renderTopbar();
    App.renderSaved();
    App.renderConn();
    if (App.syncRememberControl) App.syncRememberControl();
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
      const view = els().viewDashboard;
      if (view) {
        view.setAttribute('tabindex', '-1');
        view.focus({ preventScroll: true });
      }
    }, 40);
  };

  // ---------------------------------------------------------------------
  // Tabs
  // ---------------------------------------------------------------------
  App.activateTab = function activateTab(tab, { focus = false } = {}) {
    const valid = ['overview', 'attendance', 'today', 'timetable'];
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
    els().viewDashboard.dataset.tab = next;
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
    e.heroAdvice.textContent = has ? `${o.advice}.` : 'No attendance report yet - profile and timetable still sync.';
    e.heroVerdict.textContent = has ? `${o.adviceShort} \u00b7 ${summary.target}%` : 'No report yet';
    e.heroAdvice.className = `hero-advice st-${has ? o.status : 'neutral'}`;
    e.heroVerdict.className = `hero-verdict st-${has ? o.status : 'neutral'}`;
    e.heroMeterFill.style.width = `${has ? Math.max(0, Math.min(100, o.percentage)) : 0}%`;
    e.heroMeterTarget.style.left = `${summary.target}%`;
    e.heroLegendCounts.textContent = has ? `${o.attended} / ${o.held}` : 'Pending';
    e.heroLegendTarget.textContent = `TARGET ${summary.target}%`;

    App.prepareButton(e.refreshBtn);
    e.refreshBtn.querySelector('.btn-label').textContent = snap.demo ? 'REFRESH' : 'SYNC NOW';

    const p = snap.profile || {};
    e.heroAvatar.textContent = App.initials(p.name, snap.demo ? p.rollNumber : state.roll);
    e.heroAccountName.textContent = App.displayName(p.name) || (snap.demo ? 'Demo student' : 'AUS student');
    const shortBranch = (value) => {
      const text = String(value || '').trim();
      if (!text) return '';
      return text
        .replace(/Computer Science\s*(?:&|and)\s*Engineering/gi, 'CSE')
        .replace(/Electronics\s*(?:&|and)\s*Communication Engineering/gi, 'ECE')
        .replace(/Electrical\s*(?:&|and)\s*Electronics Engineering/gi, 'EEE')
        .replace(/Artificial Intelligence\s*(?:&|and)\s*Machine Learning/gi, 'AI & ML')
        .replace(/Artificial Intelligence\s*(?:&|and)\s*Data Science/gi, 'AI & DS')
        .replace(/Mechanical Engineering/gi, 'Mechanical')
        .replace(/Civil Engineering/gi, 'Civil')
        .replace(/\s+/g, ' ')
        .trim();
    };
    // Sidebar keeps only branch + semester; roll, demo label and degree are
    // already in the main greeting header.
    const sidebarParts = [];
    const sidebarBranch = shortBranch(p.branch);
    if (sidebarBranch) sidebarParts.push(sidebarBranch);
    if (p.semester) sidebarParts.push(p.semester);
    e.heroAccountMeta.textContent = sidebarParts.join(' · ') || 'AUS student';
    e.heroAccountMeta.title = [p.course, p.branch, p.semester].filter(Boolean).join(' · ');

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
    if (snap.attendanceCarriedFrom) stampParts.push(`cached ${App.formatRelative(snap.attendanceCarriedFrom)}`);
    if (snap.syncedAt) stampParts.push(`synced ${App.formatRelative(snap.syncedAt)}`);
    else stampParts.push(sourceLabel.toLowerCase());
    e.heroStamp.textContent = stampParts.join(' · ');
  }

  function renderHead(snap, summary) {
    const e = els();
    const istDate = snap.todayView && snap.todayView.date;
    e.dashDateEyebrow.textContent = (App.formatLongDate(istDate || new Date()) || '').toUpperCase() || 'DASHBOARD';
    const p = snap.profile || {};
    const first = App.displayName(p.name).split(/\s+/)[0] || '';
    e.dashGreeting.textContent = first || App.displayName(p.name) || 'Welcome';
    const shortBranch = (value) =>
      String(value || '')
        .trim()
        .replace(/Computer Science\s*(?:&|and)\s*Engineering/gi, 'CSE')
        .replace(/Electronics\s*(?:&|and)\s*Communication Engineering/gi, 'ECE')
        .replace(/Electrical\s*(?:&|and)\s*Electronics Engineering/gi, 'EEE')
        .replace(/Artificial Intelligence\s*(?:&|and)\s*Machine Learning/gi, 'AI & ML')
        .replace(/Artificial Intelligence\s*(?:&|and)\s*Data Science/gi, 'AI & DS')
        .replace(/Mechanical Engineering/gi, 'Mechanical')
        .replace(/Civil Engineering/gi, 'Civil')
        .replace(/\s+/g, ' ')
        .trim();
    const meta = [];
    if (state.isDemo) meta.push(p.rollNumber || '-');
    else if (state.roll || p.rollNumber) meta.push(state.roll || p.rollNumber);
    const branchText = shortBranch(p.branch);
    if (branchText) meta.push(branchText);
    e.dashMeta.innerHTML = meta.map((m) => `<span>${esc(m)}</span>`).join('<span class="sep">·</span>');
    e.dashMeta.title = [p.rollNumber, p.course, p.branch, p.semester].filter(Boolean).join(' · ');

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
    const enabledRolls = Array.isArray(sched.rolls) && sched.rolls.length ? sched.rolls : sched.roll ? [sched.roll] : [];
    if (!snap.demo && sched.active && enabledRolls.includes(state.roll)) {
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

  const AUTH_REASONS = ['session_expired', 'awaiting_turnstile', 'invalid_credentials'];

  // One shared description of the account's latest sign-in problem. The
  // server broadcasts and persists it, so every device shows the same state
  // even when its own request was the one that timed out.
  App.currentAuthIssue = function currentAuthIssue() {
    if (state.isDemo) return null;
    const issue = state.authIssue;
    if (!issue || !AUTH_REASONS.includes(issue.reason)) return null;
    if (issue.roll && state.roll && issue.roll !== state.roll) return null;
    return issue;
  };

  App.isSessionExpired = function isSessionExpired() {
    if (state.isDemo) return false;
    const sched = state.scheduler || {};
    const enabledRolls = Array.isArray(sched.rolls) && sched.rolls.length ? sched.rolls : sched.roll ? [sched.roll] : [];
    const activeHere = Boolean(sched.active && enabledRolls.includes(state.roll));
    const issue = App.currentAuthIssue();
    // An individual account can still carry its own auth issue while auto-sync
    // keeps the other accounts running.
    if (issue) return true;
    if (activeHere) return false;
    if (AUTH_REASONS.includes(sched.reason) && (!sched.roll || sched.roll === state.roll)) return true;
    return false;
  };

  App.isAwaitingTurnstile = function isAwaitingTurnstile() {
    if (state.isDemo) return false;
    const sched = state.scheduler || {};
    if (sched.reason === 'awaiting_turnstile' && (!sched.roll || sched.roll === state.roll)) return true;
    const issue = App.currentAuthIssue();
    return Boolean(issue && issue.reason === 'awaiting_turnstile');
  };

  App.noteAuthErrorFromApi = function noteAuthErrorFromApi(err, roll) {
    const code = err && err.code;
    const canonical = err && err.authIssue && AUTH_REASONS.includes(err.authIssue.reason) ? err.authIssue : null;
    if (canonical) {
      state.authIssue = { ...canonical };
      if (canonical.roll && /^[A-Z0-9]{4,20}$/.test(canonical.roll)) {
        App.storageSet('aus-auth-focus-roll', canonical.roll);
      }
      return;
    }
    const reason =
      code === 'TURNSTILE_TIMEOUT'
        ? 'awaiting_turnstile'
        : code === 'INVALID_CREDENTIALS'
          ? 'invalid_credentials'
          : code === 'SESSION_EXPIRED'
            ? 'session_expired'
            : null;
    if (!reason) return;
    state.authIssue = {
      roll: roll || state.roll,
      code,
      reason,
      message: (err && err.message) || '',
      hint: (err && err.hint) || '',
      at: new Date().toISOString(),
    };
    if (state.authIssue.roll && /^[A-Z0-9]{4,20}$/.test(state.authIssue.roll)) {
      App.storageSet('aus-auth-focus-roll', state.authIssue.roll);
    }
  };

  App.renderSchedulerUI = function renderSchedulerUI() {
    const e = els();
    if (!e.autoToggle) return;
    const sched = state.scheduler || {};
    const enabledRolls = Array.isArray(sched.rolls) && sched.rolls.length ? sched.rolls : sched.roll ? [sched.roll] : [];
    const activeHere = Boolean(sched.active && enabledRolls.includes(state.roll) && !state.isDemo);
    const expired = App.isSessionExpired();
    const awaiting = App.isAwaitingTurnstile();
    const selfHealOn = Boolean(state.selfHeal && state.selfHeal.enabled && !state.isDemo);
    const hasCredential = Boolean(state.selfHeal && state.selfHeal.credentialStored && !state.isDemo);
    // Demo mode has no live scheduler or credential — hide both rows instead
    // of leaving two dead switches on the summary card.
    if (e.autoRow) e.autoRow.hidden = state.isDemo;
    if (e.selfHealRow) e.selfHealRow.hidden = state.isDemo || !hasCredential;
    e.autoToggle.setAttribute('aria-checked', activeHere ? 'true' : 'false');
    e.autoToggle.disabled = state.isDemo || !state.snapshot || Boolean(state.busy);
    e.autoToggle.setAttribute('aria-label', activeHere ? 'Turn automatic sync off' : 'Turn automatic sync on');

    let sub = 'Off — sync when you want';
    if (state.isDemo) sub = 'Not available in demo mode';
    else if (activeHere) {
      if (sched.running) sub = 'Syncing now…';
      else if (sched.resting) sub = `Resting — ${sched.resting.label} · resumes ${sched.resting.resumesDate}`;
      else if (sched.nextRunAt && sched.nextKind === 'rest-day') {
        const when = formatDuration(Date.parse(sched.nextRunAt) - Date.now());
        sub = `Resting — resumes in ${when}`;
      } else if (sched.nextRunAt) {
        const when = formatDuration(Date.parse(sched.nextRunAt) - Date.now());
        if (sched.nextKind === 'class-end') sub = `After every class · next ${when}`;
        else if (sched.nextKind === 'interval') sub = `After every class · next check ${when}`;
        else sub = `Every ${sched.intervalHours}h · next ${when}`;
      } else sub = `After every class while the tracker runs (fallback ${sched.intervalHours}h)`;
      if (enabledRolls.length > 1) sub = `All ${enabledRolls.length} accounts · ${sub}`;
      if (selfHealOn) sub += ' · auto-reconnect on';
    } else if (sched.active && enabledRolls.length && !enabledRolls.includes(state.roll)) {
      sub = `On for ${enabledRolls.length} account${enabledRolls.length === 1 ? '' : 's'} — turn on to include this account`;
    } else if (expired) {
      sub = awaiting ? 'Paused — sign in again to resume' : 'Paused — portal session expired';
    }
    e.autoSub.textContent = sub;

    if (e.selfHealToggle) {
      const canToggle = Boolean(state.snapshot) && !state.isDemo && !state.busy;
      const checked = selfHealOn && hasCredential;
      e.selfHealToggle.setAttribute('aria-checked', checked ? 'true' : 'false');
      e.selfHealToggle.disabled = !canToggle;
      e.selfHealToggle.setAttribute('aria-label', checked ? 'Turn auto-reconnect off and delete saved password' : 'Turn auto-reconnect on');
      if (e.selfHealSub) {
        let help = 'Off — tick Auto-reconnect when signing in';
        if (checked) {
          help = sched.lastSelfHealAt
            ? `On — last ${App.formatRelative(sched.lastSelfHealAt)}`
            : 'On — reconnects automatically';
        } else if (hasCredential) {
          help = 'Paused — turn off to delete saved password';
        }
        e.selfHealSub.textContent = help;
      }
    }

    e.sessionBanner.hidden = !expired;
    e.heroReauthBtn.hidden = !expired;
    if (expired) {
      const issue = App.currentAuthIssue();
      const reason = issue ? issue.reason : sched.reason;
      const who = (issue && issue.roll) || sched.roll || state.roll || 'this account';
      const relayOnly = Boolean(state.capabilities && state.capabilities.relayOnly);
      if (e.sessionBannerTitle) {
        e.sessionBannerTitle.textContent = awaiting
          ? 'Sign in again to resume auto-sync'
          : reason === 'invalid_credentials'
            ? 'Password needs updating'
            : 'Auto-sync is paused';
      }
      if (awaiting) {
        e.sessionBannerText.textContent = relayOnly
          ? `Automatic checks for ${who} are paused. The AUS portal needs a fresh Cloudflare verification, which this hosted tracker cannot complete by itself — sign in again from a home connection to resume on every device.`
          : `Automatic checks for ${who} are paused. The AUS portal needs a Cloudflare verification to sign in — sign in again to resume.`;
      } else if (reason === 'invalid_credentials') {
        e.sessionBannerText.textContent = `The saved ECAP password for ${who} was rejected, so automatic sign-in is paused. Enter the current password to resume.`;
      } else {
        e.sessionBannerText.textContent = `The AUS portal session for ${who} expired, so automatic checks are paused. ${selfHealOn ? 'Auto-reconnect will retry on the next check.' : 'Sign in once more (or turn Auto-reconnect on) to resume.'}`;
      }
      e.heroReauthBtn.textContent = awaiting
        ? 'SIGN IN AGAIN'
        : reason === 'invalid_credentials'
          ? 'UPDATE PASSWORD'
          : 'RECONNECT';
    }
  };

  async function toggleSelfHeal() {
    if (App.isBusy() || state.isDemo || !state.snapshot) return;
    const turnOn = !(state.selfHeal && state.selfHeal.enabled);
    state.busy = 'selfheal';
    App.renderConn();
    App.renderSchedulerUI();
    try {
      const data = await App.api('/api/self-heal', {
        method: 'POST',
        body: { rollNumber: state.roll, enabled: turnOn },
      });
      if (data.selfHeal) state.selfHeal = data.selfHeal;
      if (data.scheduler) state.scheduler = data.scheduler;
      App.renderDashboard();
      App.toast(
        turnOn ? 'success' : 'info',
        turnOn ? 'Auto-reconnect on' : 'Auto-reconnect off',
        turnOn
          ? 'If the ECAP session expires, the tracker will sign back in automatically.'
          : 'The saved ECAP password was removed. Reconnect manually if the session expires.'
      );
    } catch (err) {
      App.toastApiError(err, 'Could not update auto-reconnect');
    } finally {
      state.busy = null;
      App.renderConn();
      App.renderSchedulerUI();
    }
  }
  App.toggleSelfHeal = toggleSelfHeal;

  async function toggleAuto() {
    if (App.isBusy() || state.isDemo || !state.snapshot) return;
    const sched = state.scheduler || {};
    const enabledRolls = Array.isArray(sched.rolls) && sched.rolls.length ? sched.rolls : sched.roll ? [sched.roll] : [];
    const stop = Boolean(sched.active && enabledRolls.includes(state.roll));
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
      else {
        const count = Array.isArray(state.scheduler.rolls) ? state.scheduler.rolls.length : 1;
        App.toast(
          'success',
          'Auto-sync on',
          count > 1
            ? `All ${count} accounts are checked right after every class ends (fallback every ${state.scheduler.intervalHours}h).`
            : `The tracker checks the portal right after every class ends (fallback every ${state.scheduler.intervalHours}h).`
        );
      }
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
    const wasDown = Boolean(state.serverDown);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch('/api/health', { headers: { Accept: 'application/json' }, signal: controller.signal });
      clearTimeout(timer);
      if (res.status === 401) {
        // The server answered; this is an auth problem for /api/state to report.
        state.serverDown = false;
        App.renderConn();
        return;
      }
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
      // The backend just came back after an outage: reload this device's own
      // workspace automatically instead of leaving the stale offline/login
      // screen until a manual browser refresh.
      if (wasDown && !state.isDemo && !state.recovering && !App.isBusy() && typeof App.reloadState === 'function') {
        state.recovering = true;
        Promise.resolve()
          .then(() => App.reloadState())
          .catch(() => {})
          .then(() => {
            state.recovering = false;
          });
      }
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
      const normalized = App.normalizeRoll(roll);
      if (App.isRoll(normalized)) {
        App.rememberRoll(normalized);
        App.setActiveRoll(normalized);
      }
      App.storageSet('aus-auth-focus-roll', '');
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
          [0, 8, 'Connecting to the AUS portal…'],
          [2200, 24, 'Preparing the sign-in for this roll number…'],
          [8000, 44, 'Completing the Cloudflare security check…'],
          [26000, 62, 'Signing in to ECAP and reading attendance…'],
          [60000, 78, 'The portal is responding slowly — still signing in…'],
          [100000, 90, 'Still working — almost there…'],
        ]
      : [
          [0, 8, 'Checking your active AUS session…'],
          [1500, 34, 'Reading attendance, profile and timetable from ECAP…'],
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
      App.setFieldError('roll', 'Use letters and numbers only (your AUS roll number).');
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
    const remember = Boolean(e.loginRemember && e.loginRemember.checked);
    if (!validateLoginForm(roll)) return;

    App.hideLoginError();
    startLoginBusy(Boolean(pass));
    try {
      const data = await App.api('/api/sync', {
        method: 'POST',
        body: { rollNumber: roll, password: pass, ...(pass ? { remember } : {}) },
      });
      stopLoginBusy();
      applySyncPayload(data, { demo: false });
      if (!Array.isArray(data.accounts)) await App.refreshAccounts();
      e.loginPass.value = '';
      if (App.syncRememberControl) App.syncRememberControl();
      App.pollHealth();
      App.showDashboard();
      const sum = App.computeSummary(state.snapshot, state.settings.target);
      if (sum.stats.hasAttendance) {
        App.toast('success', 'Synced with ECAP', `${sum.overall.percentage}% overall · ${sum.overall.attended} of ${sum.overall.held} classes attended.`);
      } else {
        App.toast('warn', 'Connected — attendance report pending', 'Profile was synced. The portal is not exposing the attendance report right now.');
      }
    } catch (err) {
      stopLoginBusy();
      // Keep this roll pinned to the failure so a reload shows the same error
      // for the same number instead of falling back to a saved account.
      if (App.isRoll(roll)) App.storageSet('aus-auth-focus-roll', roll);
      if (['SESSION_EXPIRED', 'TURNSTILE_TIMEOUT', 'INVALID_CREDENTIALS'].includes(err && err.code)) {
        App.noteAuthErrorFromApi(err, roll);
      }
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
      App.toast('info', 'Demo mode', 'These are sample numbers — nothing was sent to the AUS portal. Use EXIT DEMO in the top bar to return to sign in.');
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
    if (e.heroReauthBtn) e.heroReauthBtn.disabled = true;
    App.renderSchedulerUI();
    let reauthError = null;
    try {
      const data = demo
        ? await App.api('/api/demo', { method: 'POST' })
        : await App.api('/api/refresh', { method: 'POST', body: { rollNumber: state.roll } });
      applySyncPayload(data, { demo });
      if (demo) state.roll = 'demo';
      else if (!Array.isArray(data.accounts)) await App.refreshAccounts();
      App.pollHealth();
      App.renderDashboard();
      App.renderTopbar();
      if (demo) {
        App.toast('info', 'Demo refreshed', 'The sample snapshot was regenerated.');
      } else {
        const sum = App.computeSummary(state.snapshot, state.settings.target);
        const carried = state.snapshot && state.snapshot.source === 'portal-cached';
        if (carried) {
          App.toast(
            'warn',
            'Saved attendance shown',
            'The portal did not return the attendance report on this check. Your last known report is still shown; profile and timetable were refreshed.'
          );
        } else if (sum.stats.hasAttendance) {
          App.toast('success', 'Attendance updated', `${sum.overall.percentage}% overall · ${sum.overall.attended} of ${sum.overall.held} classes attended.`);
        } else {
          App.toast('warn', 'Attendance report not published', 'Profile and timetable were refreshed, but the portal did not return an attendance report.');
        }
      }
    } catch (err) {
      if (!demo && ['SESSION_EXPIRED', 'TURNSTILE_TIMEOUT', 'INVALID_CREDENTIALS'].includes(err.code)) {
        App.noteAuthErrorFromApi(err, state.roll);
        reauthError = err;
      } else App.toastApiError(err, 'Sync failed');
    } finally {
      state.busy = null;
      App.setButtonLoading(e.refreshBtn, false);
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
    const code = err && err.code;
    const awaiting = code === 'TURNSTILE_TIMEOUT';
    const invalid = code === 'INVALID_CREDENTIALS';
    const relayOnly = Boolean(state.capabilities && state.capabilities.relayOnly);
    const issue = App.currentAuthIssue();
    const detail =
      (issue && `${issue.message}${issue.hint ? ` ${issue.hint}` : ''}`) ||
      (err && App.errorText(err)) ||
      'The AUS portal session has expired.';
    const resume = awaiting
      ? `Sign in again with your ECAP password${relayOnly ? ' from a home connection — this hosted tracker cannot finish the portal’s Cloudflare verification on its own' : ''}.`
      : invalid
        ? `Enter the current ECAP password for ${roll} to reconnect.`
        : `Enter your ECAP password for ${roll} to reconnect.`;
    const lead = `${detail} ${resume}`;
    const modalTitle = invalid ? 'Update your AUS password' : awaiting ? 'Verify and reconnect your AUS account' : 'Reconnect your AUS account';
    const eyebrow = invalid ? 'PASSWORD REJECTED' : awaiting ? 'VERIFICATION REQUIRED' : 'SESSION EXPIRED';
    const primaryLabel = invalid ? 'UPDATE PASSWORD' : awaiting ? 'SIGN IN AGAIN' : 'RECONNECT';
    App.openModal({
      eyebrow,
      title: modalTitle,
      html: `
        <p>${esc(lead)}</p>
        <label class="modal-field" for="reauthPass">
          <span>ECAP PASSWORD FOR ${esc(String(roll).toUpperCase())}</span>
          <input id="reauthPass" type="password" autocomplete="current-password" maxlength="128" placeholder="Your ECAP password">
        </label>
        <label class="remember-row remember-row-modal" for="reauthRemember">
          <input id="reauthRemember" type="checkbox">
          <span class="remember-copy">
            <strong>Turn on Auto-reconnect</strong>
            <small>Encrypted on the tracker · reconnects expired sessions.</small>
          </span>
        </label>
        <p class="modal-error" id="reauthErr" hidden></p>`,
      actions: [
        { label: 'CANCEL', variant: 'outline', onClick: () => App.closeModal() },
        {
          label: primaryLabel,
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
              const rememberEl = $('#reauthRemember', els().modal);
              const remember = Boolean(rememberEl && rememberEl.checked);
              const data = await App.api('/api/refresh', {
                method: 'POST',
                body: { rollNumber: state.roll, password: pass, remember },
              });
              applySyncPayload(data, { demo: false });
              if (!Array.isArray(data.accounts)) await App.refreshAccounts();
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
              if (['SESSION_EXPIRED', 'TURNSTILE_TIMEOUT', 'INVALID_CREDENTIALS'].includes(e2 && e2.code)) {
                App.noteAuthErrorFromApi(e2, state.roll);
              }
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
})();
