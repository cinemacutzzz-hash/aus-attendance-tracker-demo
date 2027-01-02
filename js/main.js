/* AUS Tracker — bootstrap, DOM events, SSE updates. */
(function () {
  'use strict';

  const App = window.AUS;
  const { $, $$ } = App;
  const state = App.state;
  const TABS = ['overview', 'attendance', 'today', 'timetable'];
  const minDelay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let splashHidden = false;
  let lastReauthModalAt = 0;

  function hideSplash() {
    if (splashHidden) return;
    splashHidden = true;
    const splash = App.els.splash;
    if (!splash) return;
    splash.classList.add('is-done');
    setTimeout(() => {
      splash.hidden = true;
    }, 520);
  }

  // Auto-reconnect needs a password to save. Keep the opt-in disabled until
  // the student types one so ticking it without a password can never silently
  // do nothing.
  function syncRememberControl() {
    const e = App.els;
    const hasPassword = Boolean(e.loginPass.value);
    if (!hasPassword) e.loginRemember.checked = false;
    e.loginRemember.disabled = !hasPassword;
    if (e.loginRememberRow) e.loginRememberRow.classList.toggle('is-disabled', !hasPassword);
    if (e.loginRememberHint) {
      e.loginRememberHint.textContent = hasPassword
        ? 'Encrypted on the tracker · optional'
        : 'Enter your ECAP password to save it encrypted';
    }
  }
  App.syncRememberControl = syncRememberControl;

  // ---------------------------------------------------------------------
  // Initial state
  // ---------------------------------------------------------------------
  async function loadInitialState() {
    try {
      // A device that just failed to sign in keeps showing that roll's error
      // after reload; otherwise ask only for this device's own active roll (or
      // an unbound login state), never the hosted server's globally last one.
      const focusRoll = App.normalizeRoll(App.storageGet('aus-auth-focus-roll') || '');
      const statePath = App.isRoll(focusRoll)
        ? `/api/state?roll=${encodeURIComponent(focusRoll)}`
        : App.initialStatePath();
      // Retry brief network/backend blips so a momentary outage does not leave
      // the device stuck on "Could not reach the hosted tracker backend".
      const [res] = await Promise.all([
        App.api(statePath, { retries: 2, retryDelayMs: 900 }),
        App.pollHealth(),
        minDelay(850),
      ]);
      App.hydrateFromState(res);
      if (!TABS.includes(state.tab)) state.tab = 'overview';
      state.previewTarget = null;
      // A pinned failure from a roll that does have an older cache still needs
      // the login screen + error after reload: the student just tried to sign
      // in again and was rejected, so silently showing the stale dashboard (or
      // the previous account on this device) hides why nothing is updating.
      const pinnedIssue = state.roll === focusRoll ? App.currentAuthIssue() : null;
      if (state.snapshot && !pinnedIssue) {
        App.showDashboard();
      } else {
        App.showLogin();
        if (state.roll && /^[A-Z0-9]{4,20}$/.test(state.roll) && App.els.loginRoll && !App.els.loginRoll.value) {
          App.els.loginRoll.value = state.roll;
        }
        const issue = App.currentAuthIssue();
        if (issue) {
          App.showLoginError({
            code: issue.code,
            message: issue.message,
            hint: issue.hint,
            authIssue: issue,
            status: 409,
          });
        }
      }
    } catch (err) {
      // A JSON error with an HTTP status means the server answered; only a
      // transport failure means it is down. Auth errors stay auth errors.
      state.serverDown = !err || !err.status;
      App.showLogin();
      App.renderConn();
      hideSplash();
      App.toastApiError(err, 'Tracker server is not reachable');
    } finally {
      hideSplash();
    }
  }
  // Let the health poller retry the initial load automatically when the
  // backend comes back after an outage.
  App.reloadState = loadInitialState;

  // ---------------------------------------------------------------------
  // Live server events (SSE)
  // ---------------------------------------------------------------------
  function targetAdjusting() {
    const active = document.activeElement;
    return state.previewTarget != null || (active && active.id === 'targetRange');
  }

  function rerenderFromBackground() {
    if (state.view !== 'dashboard' || !state.snapshot || state.modalOpen) return;
    if (targetAdjusting()) {
      App.renderSchedulerUI();
      return;
    }
    App.renderDashboard();
    App.renderTopbar();
  }

  function notifyExpired(roll) {
    const issue = App.currentAuthIssue();
    const reason = (issue && issue.reason) || (state.scheduler && state.scheduler.reason) || 'session_expired';
    const key = `${roll}:${reason}`;
    if (state._expiredNotified === key) return;
    state._expiredNotified = key;
    if (reason === 'awaiting_turnstile') {
      App.toast('warn', 'Sign in again to resume', 'The portal needs a fresh Cloudflare verification. Sign in again to keep syncing on every device.');
    } else if (reason === 'invalid_credentials') {
      App.toast('warn', 'Password needs updating', 'The saved ECAP password was rejected. Enter the current password to resume auto-sync.');
    } else if (reason === 'session_expired') {
      App.toast('warn', 'Auto-sync paused', 'The AUS portal session expired. Sign in again with Reconnect.');
    }
  }

  async function handleServerEvent(msg) {
    if (!msg || !msg.type) return;
    if (msg.type === 'sync') {
      if (!msg.ok) {
        if (state.isDemo) return;
        if (msg.roll && msg.roll !== state.roll) return;
        const code = msg.error && msg.error.code;
        if (msg.authIssue !== undefined) state.authIssue = msg.authIssue;
        if (code === 'SESSION_EXPIRED' || code === 'TURNSTILE_TIMEOUT' || code === 'INVALID_CREDENTIALS') {
          // Self-heal failed: reflect the paused state right away (the
          // scheduler event that follows carries the final reason). This
          // applies even to a background tab so all devices converge.
          if (!state.authIssue) App.noteAuthErrorFromApi(msg.error, msg.roll || state.roll);
          const reason = code === 'TURNSTILE_TIMEOUT' ? 'awaiting_turnstile' : code === 'INVALID_CREDENTIALS' ? 'invalid_credentials' : 'session_expired';
          state.scheduler = { ...(state.scheduler || {}), active: false, reason, roll: msg.roll || state.roll, nextRunAt: null, running: false };
          App.renderSchedulerUI();
          if (state.view === 'dashboard' && !App.isBusy() && !state.modalOpen) notifyExpired(msg.roll || state.roll);
        } else if (msg.error && state.view === 'dashboard' && !App.isBusy() && !state.modalOpen) {
          App.toastApiError(msg.error, 'Background sync failed');
        }
        return;
      }
      if (App.isBusy() || state.modalOpen) return;
      if (!msg.roll || msg.roll !== state.roll || state.isDemo) return;
      state.authIssue = null;
      const before = state.snapshot ? App.computeSummary(state.snapshot, state.settings.target) : null;
      const beforeSource = state.snapshot ? state.snapshot.source : '';
      state.snapshot = msg.snapshot;
      state.history = Array.isArray(msg.history) ? msg.history : state.history;
      const after = App.computeSummary(state.snapshot, state.settings.target);
      rerenderFromBackground();
      const changed =
        !before ||
        before.stats.hasAttendance !== after.stats.hasAttendance ||
        before.overall.held !== after.overall.held ||
        before.overall.attended !== after.overall.attended ||
        before.subjects.length !== after.subjects.length ||
        beforeSource !== state.snapshot.source;
      if (changed) {
        if (after.stats.hasAttendance) {
          App.toast('success', 'Attendance updated in the background', `${after.overall.percentage}% overall · ${after.overall.attended} of ${after.overall.held} classes attended.`);
        } else {
          App.toast('info', 'Background sync finished', 'Profile was refreshed; the attendance report is still not available.');
        }
      }
      if (Array.isArray(msg.accounts)) state.accounts = msg.accounts;
      else App.refreshAccounts();
      return;
    }

    if (msg.type === 'scheduler') {
      state.scheduler = msg.scheduler || {};
      if (state.scheduler.active) state._expiredNotified = null;
      if (
        ['session_expired', 'awaiting_turnstile', 'invalid_credentials'].includes(state.scheduler.reason) &&
        state.scheduler.roll &&
        state.scheduler.roll === state.roll &&
        !state.isDemo
      ) {
        notifyExpired(state.scheduler.roll);
      }
      rerenderFromBackground();
      return;
    }

    if (msg.type === 'authIssue') {
      if (state.isDemo) return;
      if (msg.roll && state.roll && msg.roll !== state.roll) return;
      if (msg.authIssue) {
        state.authIssue = msg.authIssue;
      } else {
        if (state.authIssue && (!msg.roll || state.authIssue.roll === msg.roll || state.roll === msg.roll)) {
          state.authIssue = null;
        }
        const sched = state.scheduler || {};
        if (sched.reason === 'awaiting_turnstile' && (!msg.roll || !sched.roll || sched.roll === msg.roll)) {
          state.scheduler = { ...sched, reason: null };
        }
        const focus = App.normalizeRoll(App.storageGet('aus-auth-focus-roll') || '');
        if (!focus || focus === msg.roll) App.storageSet('aus-auth-focus-roll', '');
        if (state.view === 'login' && !App.isBusy()) App.hideLoginError();
      }
      if (state.view === 'dashboard') App.renderSchedulerUI();
      return;
    }

    if (msg.type === 'selfheal') {
      if (msg.roll && state.roll && msg.roll !== state.roll) return;
      if (msg.selfHeal) state.selfHeal = msg.selfHeal;
      if (state.view === 'dashboard') App.renderSchedulerUI();
      return;
    }

    if (msg.type === 'settings') {
      if (msg.settings) state.settings = msg.settings;
      if (App.isBusy() || state.previewTarget != null) return;
      if (!msg.roll || msg.roll !== state.roll) return;
      const active = document.activeElement;
      if (state.view === 'dashboard' && state.snapshot && !state.modalOpen && (!active || active.id !== 'targetRange')) {
        if (msg.snapshot) {
          state.snapshot = msg.snapshot;
          state.history = Array.isArray(msg.history) ? msg.history : state.history;
        }
        App.renderDashboard();
      }
      return;
    }

    if (msg.type === 'demo') {
      if (App.isBusy() || state.modalOpen || !state.isDemo) return;
      if (msg.snapshot) {
        state.snapshot = msg.snapshot;
        state.history = Array.isArray(msg.history) ? msg.history : state.history;
        if (state.view === 'dashboard') {
          App.renderDashboard();
          App.renderTopbar();
        }
      }
      return;
    }

    if (msg.type === 'accounts') {
      await App.refreshAccounts();
      if (!state.isDemo && state.roll && state.view === 'dashboard' && !state.accounts.some((a) => a.roll === state.roll)) {
        state.snapshot = null;
        state.history = [];
        state.roll = null;
        App.showLogin();
        App.toast('info', 'Account removed', 'This account was removed from another tab.');
      }
    }
  }

  function startEvents() {
    if (!('EventSource' in window)) return;
    const source = new EventSource(`/api/events?visitor=${encodeURIComponent(App.visitorHeader())}`);
    source.onmessage = (event) => {
      let msg = null;
      try {
        msg = JSON.parse(event.data);
      } catch (_) {
        return;
      }
      Promise.resolve(handleServerEvent(msg)).catch(() => {});
    };
    source.onopen = () => {
      state.serverDown = false;
      App.renderConn();
    };
    // EventSource reconnects on its own; health polling covers the meantime.
  }

  // ---------------------------------------------------------------------
  // Event wiring
  // ---------------------------------------------------------------------
  function wireEvents() {
    const e = App.els;

    e.loginForm.addEventListener('submit', (event) => App.submitLogin(event));

    e.loginRoll.addEventListener('input', () => {
      const input = e.loginRoll;
      const start = input.selectionStart;
      const upper = input.value.toUpperCase();
      if (upper !== input.value) {
        input.value = upper;
        try {
          input.setSelectionRange(start, start);
        } catch (_) {}
      }
      App.setFieldError('roll', '');
      App.hideLoginError();
      // Editing the roll dismisses any pinned failure for a different number,
      // so a reload never resurrects an error the student already moved past.
      const pinned = App.normalizeRoll(App.storageGet('aus-auth-focus-roll') || '');
      if (pinned && pinned !== App.normalizeRoll(input.value)) {
        App.storageSet('aus-auth-focus-roll', '');
      }
    });

    e.loginPass.addEventListener('input', () => {
      App.setFieldError('pass', '');
      App.hideLoginError();
      syncRememberControl();
    });

    e.passToggle.addEventListener('click', () => {
      const showing = e.loginPass.type === 'text';
      e.loginPass.type = showing ? 'password' : 'text';
      e.passToggle.classList.toggle('is-visible', !showing);
      e.passToggle.setAttribute('aria-pressed', showing ? 'false' : 'true');
      e.passToggle.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
      e.loginPass.focus();
    });

    e.demoBtn.addEventListener('click', (event) => App.runDemo(event.currentTarget));
    e.themeBtn.addEventListener('click', () => App.toggleTheme());

    e.brandBtn.addEventListener('click', () => {
      if (App.isBusy()) return;
      App.closeModal();
      if (state.view === 'dashboard') App.showLogin();
      else if (state.snapshot) App.showDashboard();
    });

    e.switchBtn.addEventListener('click', () => {
      if (App.isBusy()) return;
      App.closeModal();
      App.showLogin();
      e.loginRoll.focus();
      e.loginRoll.select();
    });

    e.savedList.addEventListener('click', (event) => {
      const removeBtn = event.target.closest('[data-saved-remove]');
      if (removeBtn) {
        const roll = removeBtn.getAttribute('data-saved-remove');
        const account = state.accounts.find((a) => a.roll === roll);
        App.openRemoveModal(roll, account && account.name ? `${App.displayName(account.name)} (${roll})` : roll);
        return;
      }
      const openBtn = event.target.closest('[data-saved-open]');
      if (openBtn) App.openAccount(openBtn.getAttribute('data-saved-open'));
    });

    e.modalClose.addEventListener('click', () => App.closeModal());
    e.modal.addEventListener('click', (event) => {
      if (event.target === e.modal) App.closeModal();
    });
    e.modal.addEventListener('close', () => {
      state.modalOpen = false;
    });

    document.addEventListener('click', (event) => {
      const modalBtn = event.target.closest('[data-modal]');
      if (modalBtn) App.openInfoModal(modalBtn.getAttribute('data-modal'));
    });

    e.dashTabs.addEventListener('click', (event) => {
      const tab = event.target.closest('.tab');
      if (tab && !tab.disabled) App.activateTab(tab.dataset.tab);
    });

    e.dashTabs.addEventListener('keydown', (event) => {
      const tabs = $$('.tab', e.dashTabs);
      const index = tabs.indexOf(document.activeElement);
      if (index < 0) return;
      let next = -1;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      if (next >= 0) {
        event.preventDefault();
        App.activateTab(tabs[next].dataset.tab, { focus: true });
      }
    });

    e.viewDashboard.addEventListener('click', (event) => {
      const gotoBtn = event.target.closest('[data-goto-tab]');
      if (gotoBtn) {
        App.activateTab(gotoBtn.getAttribute('data-goto-tab'));
        return;
      }
      const actionBtn = event.target.closest('[data-action]');
      if (!actionBtn) return;
      if (actionBtn.getAttribute('data-action') === 'refresh') App.refreshNow();
    });

    e.refreshBtn.addEventListener('click', () => App.refreshNow());
    e.autoToggle.addEventListener('click', () => App.toggleAuto());
    if (e.selfHealToggle) e.selfHealToggle.addEventListener('click', () => App.toggleSelfHeal());

    const openReauth = () => {
      const now = Date.now();
      if (now - lastReauthModalAt < 400) return;
      lastReauthModalAt = now;
      const issue = App.currentAuthIssue();
      const code =
        issue && issue.reason === 'awaiting_turnstile'
          ? 'TURNSTILE_TIMEOUT'
          : issue && issue.reason === 'invalid_credentials'
            ? 'INVALID_CREDENTIALS'
            : 'SESSION_EXPIRED';
      App.openReauthModal({
        code,
        message: (issue && issue.message) || 'The AUS portal session has expired.',
        hint: (issue && issue.hint) || '',
      });
    };
    e.heroReauthBtn.addEventListener('click', openReauth);
    e.sessionReauthBtn.addEventListener('click', openReauth);

    window.addEventListener('online', () => App.pollHealth());
    window.addEventListener('offline', () => {
      state.serverDown = true;
      App.renderConn();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        App.pollHealth();
        App.refreshState();
      }
    });
  }

  function init() {
    App.cacheEls();
    const savedTheme = App.storageGet('aus-theme');
    App.applyTheme(savedTheme === 'light' ? 'light' : 'dark');
    [App.els.demoBtn, App.els.refreshBtn, App.els.heroReauthBtn, App.els.sessionReauthBtn].forEach(App.prepareButton);
    App.els.loginRoll.value = '';
    App.els.loginPass.value = '';
    syncRememberControl();
    if (!TABS.includes(state.tab)) state.tab = 'overview';
    App.els.viewLogin.hidden = false;
    App.els.viewDashboard.hidden = true;
    App.renderConn();
    App.renderSaved();
    wireEvents();
    setTimeout(hideSplash, 6000);
    loadInitialState().then(() => {
      startEvents();
      setInterval(() => App.pollHealth(), 45000);
      // Recompute today's clock phases / bunk plan from /api/state every 30s.
      setInterval(() => App.refreshState(), 30000);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
