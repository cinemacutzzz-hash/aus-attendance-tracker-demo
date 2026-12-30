/* AUS Tracker — UI utilities: toasts, modal, theme, login error UI, saved list. */
(function () {
  'use strict';

  const App = window.AUS;
  const { $, esc, icon } = App;

  App.cacheEls = function cacheEls() {
    const byId = (id) => document.getElementById(id);
    App.els = {
      splash: byId('splash'),
      topbar: byId('topbar'),
      brandBtn: byId('brandBtn'),
      connPill: byId('connPill'),
      connText: byId('connText'),
      topAccount: byId('topAccount'),
      topAccountName: byId('topAccountName'),
      switchBtn: byId('switchBtn'),
      themeBtn: byId('themeBtn'),
      viewLogin: byId('viewLogin'),
      viewDashboard: byId('viewDashboard'),
      loginForm: byId('loginForm'),
      loginRoll: byId('loginRoll'),
      loginPass: byId('loginPass'),
      loginRollErr: byId('loginRollErr'),
      loginPassErr: byId('loginPassErr'),
      passToggle: byId('passToggle'),
      loginError: byId('loginError'),
      loginErrorTitle: byId('loginErrorTitle'),
      loginErrorMsg: byId('loginErrorMsg'),
      loginErrorHint: byId('loginErrorHint'),
      demoBtn: byId('demoBtn'),
      loginBtn: byId('loginBtn'),
      loginProgress: byId('loginProgress'),
      progressBar: byId('progressBar'),
      progressText: byId('progressText'),
      savedList: byId('savedList'),
      savedCount: byId('savedCount'),
      heroPercent: byId('heroPercent'),
      heroCaption: byId('heroCaption'),
      heroAdvice: byId('heroAdvice'),
      heroVerdict: byId('heroVerdict'),
      heroMeterFill: byId('heroMeterFill'),
      heroMeterTarget: byId('heroMeterTarget'),
      heroLegendCounts: byId('heroLegendCounts'),
      heroLegendTarget: byId('heroLegendTarget'),
      refreshBtn: byId('refreshBtn'),
      heroReauthBtn: byId('heroReauthBtn'),
      autoRow: byId('autoRow'),
      selfHealRow: byId('selfHealRow'),
      autoToggle: byId('autoToggle'),
      selfHealToggle: byId('selfHealToggle'),
      selfHealSub: byId('selfHealSub'),
      loginRemember: byId('loginRemember'),
      loginRememberRow: byId('loginRememberRow'),
      loginRememberHint: byId('loginRememberHint'),
      sessionBannerTitle: byId('sessionBannerTitle'),
      autoSub: byId('autoSub'),
      heroAvatar: byId('heroAvatar'),
      heroAccountName: byId('heroAccountName'),
      heroAccountMeta: byId('heroAccountMeta'),
      heroStamp: byId('heroStamp'),
      sessionBanner: byId('sessionBanner'),
      sessionBannerText: byId('sessionBannerText'),
      sessionReauthBtn: byId('sessionReauthBtn'),
      warnBanner: byId('warnBanner'),
      warnTitle: byId('warnTitle'),
      warnText: byId('warnText'),
      dashDateEyebrow: byId('dashDateEyebrow'),
      dashGreeting: byId('dashGreeting'),
      dashMeta: byId('dashMeta'),
      dashBadges: byId('dashBadges'),
      statAttended: byId('statAttended'),
      statAttendedSub: byId('statAttendedSub'),
      statMissed: byId('statMissed'),
      statMissedSub: byId('statMissedSub'),
      statRisk: byId('statRisk'),
      statRiskSub: byId('statRiskSub'),
      statCgpa: byId('statCgpa'),
      statCgpaSub: byId('statCgpaSub'),
      dashTabs: byId('dashTabs'),
      tabCountSubjects: byId('tabCountSubjects'),
      panelOverview: byId('panel-overview'),
      panelAttendance: byId('panel-attendance'),
      panelToday: byId('panel-today'),
      panelTimetable: byId('panel-timetable'),
      panelMarks: byId('panel-marks'),
      modal: byId('modal'),
      modalEyebrow: byId('modalEyebrow'),
      modalTitle: byId('modalTitle'),
      modalBody: byId('modalBody'),
      modalActions: byId('modalActions'),
      modalClose: byId('modalClose'),
      toasts: byId('toasts'),
      main: byId('main'),
    };
  };

  // ---------------------------------------------------------------------
  // Toasts
  // ---------------------------------------------------------------------
  App.toast = function toast(type, title, message) {
    const root = App.els && App.els.toasts;
    if (!root) return;
    const kind = ['success', 'error', 'warn', 'info'].includes(type) ? type : 'info';
    const iconName = kind === 'success' ? 'check' : kind === 'info' ? 'info' : 'alert';
    const node = document.createElement('div');
    node.className = `toast is-${kind}`;
    node.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    node.innerHTML = `${icon(iconName, 'toast-icon')}<div class="toast-copy"><strong></strong><span></span></div>`;
    node.querySelector('strong').textContent = title || '';
    node.querySelector('.toast-copy span').textContent = message || '';
    while (root.children.length >= 4) root.removeChild(root.firstElementChild);
    root.appendChild(node);
    let removed = false;
    const remove = () => {
      if (removed) return;
      removed = true;
      node.classList.add('is-leaving');
      setTimeout(() => node.remove(), 240);
    };
    const timer = setTimeout(remove, kind === 'error' ? 7800 : 5200);
    node.addEventListener('click', () => {
      clearTimeout(timer);
      remove();
    });
  };

  App.toastApiError = function toastApiError(err, fallbackTitle) {
    const code = err && err.code;
    const known = code && !/^HTTP_\d+$/.test(code);
    const title = known
      ? App.friendlyErrorTitle(code)
      : fallbackTitle || App.friendlyErrorTitle(code) || 'Something went wrong';
    App.toast('error', title, App.errorText(err || {}));
  };

  // ---------------------------------------------------------------------
  // Theme
  // ---------------------------------------------------------------------
  App.applyTheme = function applyTheme(theme) {
    const next = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    App.storageSet('aus-theme', next);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'light' ? '#f3f3f5' : '#09090b');
    const btn = App.els && App.els.themeBtn;
    if (btn) {
      const label = next === 'light' ? 'Switch to dark theme' : 'Switch to light theme';
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    }
  };

  App.toggleTheme = function toggleTheme() {
    const current = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    App.applyTheme(current === 'light' ? 'dark' : 'light');
  };

  // ---------------------------------------------------------------------
  // Buttons + connection pill
  // ---------------------------------------------------------------------
  App.prepareButton = function prepareButton(btn) {
    if (!btn) return;
    if (!btn.querySelector('.btn-label')) {
      const label = document.createElement('span');
      label.className = 'btn-label';
      label.textContent = btn.textContent.trim();
      const spinner = document.createElement('span');
      spinner.className = 'btn-spinner';
      spinner.setAttribute('aria-hidden', 'true');
      btn.textContent = '';
      btn.appendChild(label);
      btn.appendChild(spinner);
    }
  };

  App.setButtonLoading = function setButtonLoading(btn, loading) {
    if (!btn) return;
    App.prepareButton(btn);
    btn.classList.toggle('is-loading', Boolean(loading));
    btn.disabled = Boolean(loading);
    if (loading) btn.setAttribute('aria-busy', 'true');
    else btn.removeAttribute('aria-busy');
  };

  App.renderConn = function renderConn() {
    const s = App.state;
    const pill = App.els && App.els.connPill;
    if (!pill) return;
    const local = App.isLocalTracker();
    let text = 'OFFLINE';
    let cls = '';
    let title = local
      ? 'The tracker connects to the portal when you sign in.'
      : 'Not connected to the tracker server yet.';
    if (s.serverDown) {
      text = local ? 'SERVER OFFLINE' : 'TRACKER OFFLINE';
      title = local
        ? 'The local tracker server is not responding. Is "npm start" still running?'
        : 'The tracker server is not responding. Check your internet connection and refresh this page.';
    } else if (s.busy) {
      text = s.view === 'login' ? 'SIGNING IN' : 'SYNCING';
      cls = 'is-busy';
      title = 'Talking to the AUS portal for your sync.';
    } else if (s.chrome && s.chrome.connected) {
      text = 'PORTAL READY';
      cls = 'is-ready';
      title = 'The tracker is connected to the AUS portal and ready to sync.';
    }
    App.els.connText.textContent = text;
    pill.className = `conn-pill ${cls}`.trim();
    pill.setAttribute('title', title);
    // In demo mode the connector pill is meaningless noise in the top bar.
    pill.hidden = Boolean(s.isDemo);
  };

  // ---------------------------------------------------------------------
  // Saved accounts list
  // ---------------------------------------------------------------------
  App.renderSaved = function renderSaved() {
    const accounts = Array.isArray(App.state.accounts) ? App.state.accounts : [];
    const list = App.els.savedList;
    App.els.savedCount.textContent = `${accounts.length} SAVED`;
    if (!accounts.length) {
      list.innerHTML = `<p class="saved-empty">No saved accounts on this device yet.</p><p class="saved-demo-hint">${icon('lock')} Accounts you sign in with here are listed for quick switching — no password is stored in this browser.</p>`;
      return;
    }
    const rows = accounts
      .map((a) => {
        const name = App.displayName(a.name) || 'AUS student';
        const last = a.lastAt ? App.formatRelative(a.lastAt) : 'not synced';
        return `<div class="saved-item">
          <button class="saved-open" type="button" data-saved-open="${esc(a.roll)}">
            <span class="saved-avatar">${esc(App.initials(name, a.roll))}</span>
            <span class="saved-info">
              <span class="saved-name">${esc(name)}</span>
              <span class="saved-sub">${esc(a.roll)} · synced ${esc(last)}</span>
            </span>
          </button>
          <button class="icon-btn saved-remove" type="button" data-saved-remove="${esc(a.roll)}" aria-label="Remove ${esc(a.roll)}" title="Remove saved account">${icon('trash')}</button>
        </div>`;
      })
      .join('');
    list.innerHTML = `${rows}<p class="saved-demo-hint">${icon('lock')} Cached on the tracker · opt-in passwords are encrypted.</p>`;
  };

  // ---------------------------------------------------------------------
  // Login form feedback
  // ---------------------------------------------------------------------
  App.setFieldError = function setFieldError(field, message) {
    const input = field === 'roll' ? App.els.loginRoll : App.els.loginPass;
    const err = field === 'roll' ? App.els.loginRollErr : App.els.loginPassErr;
    input.classList.toggle('is-invalid', Boolean(message));
    input.setAttribute('aria-invalid', message ? 'true' : 'false');
    err.textContent = message || '';
    err.hidden = !message;
  };

  App.hideLoginError = function hideLoginError() {
    App.els.loginError.hidden = true;
    App.els.loginErrorTitle.textContent = '';
    App.els.loginErrorMsg.textContent = '';
    App.els.loginErrorHint.textContent = '';
  };

  App.showLoginError = function showLoginError(err) {
    App.els.loginErrorTitle.textContent = App.friendlyErrorTitle(err && err.code);
    App.els.loginErrorMsg.textContent = (err && err.message) || 'Something went wrong while talking to the portal.';
    const hintParts = [];
    if (err && err.portalMessage) hintParts.push(`Portal said: “${err.portalMessage}”`);
    if (err && err.hint) hintParts.push(err.hint);
    App.els.loginErrorHint.textContent = hintParts.join(' ');
    App.els.loginError.hidden = false;
  };

  // ---------------------------------------------------------------------
  // Modal
  // ---------------------------------------------------------------------
  let modalResolver = null;

  App.openModal = function openModal({ eyebrow = 'AUS TRACKER', title = '', html = '', actions = [] }) {
    const els = App.els;
    App.state.modalOpen = true;
    els.modalEyebrow.textContent = eyebrow;
    els.modalTitle.textContent = title;
    els.modalBody.innerHTML = html;
    els.modalActions.innerHTML = '';
    actions.forEach((action) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn btn-${action.variant || 'outline'} btn-sm`;
      btn.innerHTML = '<span class="btn-label"></span><span class="btn-spinner" aria-hidden="true"></span>';
      btn.querySelector('.btn-label').textContent = action.label || 'OK';
      btn.addEventListener('click', async () => {
        if (btn.disabled) return;
        try {
          await action.onClick(btn, App.closeModal);
        } catch (err) {
          App.setButtonLoading(btn, false);
          App.toastApiError(err, 'Something went wrong');
        }
      });
      els.modalActions.appendChild(btn);
    });
    if (!els.modal.open) {
      try {
        els.modal.showModal();
      } catch (_) {
        els.modal.setAttribute('open', '');
      }
    }
    return els.modal;
  };

  App.closeModal = function closeModal() {
    const modal = App.els && App.els.modal;
    if (!modal) return;
    App.state.modalOpen = false;
    if (typeof modal.close === 'function' && modal.open) modal.close();
    else modal.removeAttribute('open');
  };

  App.openInfoModal = function openInfoModal(kind) {
    if (kind === 'privacy') {
      App.openModal({
        eyebrow: 'PRIVACY',
        title: 'Your password stays yours.',
        html: `
          <p>Talks only to <code>info.aec.edu.in/aus</code> for your attendance, profile and marks. Nothing goes to a third party.</p>
          <ul>
            <li><strong>Password:</strong> held in memory for one sync. Never logged, never saved in the browser, and never written to disk unless <strong>Auto-reconnect</strong> is ticked - then encrypted (AES-256-GCM) on the tracker until you turn it off.</li>
            <li><strong>Account data:</strong> snapshot, profile, marks, history and target are cached on the tracker server so your dashboard works on every device you sign in from.</li>
            <li><strong>Portal session:</strong> encrypted portal cookies are kept on the tracker server so automatic syncs reuse your signed-in session.</li>
            <li><strong>Delete:</strong> removing an account clears its cached data, history and saved password from the tracker. Your ECAP account is not affected.</li>
            <li><strong>This browser:</strong> only keeps your theme and the rolls opened on this device. No password is ever stored in the browser.</li>
          </ul>
          <p>Unofficial · use only your own ECAP account.</p>`,
        actions: [{ label: 'GOT IT', variant: 'primary', onClick: () => App.closeModal() }],
      });
      return;
    }
    App.openModal({
      eyebrow: 'ABOUT',
      title: 'Built for the 75% line.',
      html: `
        <p>Unofficial companion for Aditya University AUS students. Signs in to ECAP for you and keeps your attendance in sync automatically.</p>
        <p>Attendance, bunk maths, timetable and marks in one quiet dashboard. The first sync takes 15-30 seconds while the portal verifies your session; later syncs are faster.</p>`,
      actions: [{ label: 'CLOSE', variant: 'primary', onClick: () => App.closeModal() }],
    });
  };

  App.openRemoveModal = function openRemoveModal(roll, label) {
    App.openModal({
      eyebrow: 'SAVED ACCOUNT',
      title: 'Remove this account?',
      html: `<p>Deletes cached attendance, history and auto-sync for <strong>${esc(label || 'this account')}</strong> (<code>${esc(roll)}</code>). Your ECAP account is not affected.</p>`,
      actions: [
        { label: 'KEEP IT', variant: 'outline', onClick: () => App.closeModal() },
        {
          label: 'REMOVE',
          variant: 'danger',
          onClick: async (btn) => {
            App.setButtonLoading(btn, true);
            try {
              await App.api(`/api/accounts/${encodeURIComponent(roll)}`, { method: 'DELETE' });
              App.closeModal();
              App.state.accounts = App.state.accounts.filter((a) => a.roll !== roll);
              App.forgetRoll(roll);
              if (App.state.authIssue && App.state.authIssue.roll === roll) App.state.authIssue = null;
              App.renderSaved();
              if (App.state.roll === roll) {
                App.state.snapshot = null;
                App.state.history = [];
                App.state.roll = null;
                App.state.isDemo = false;
                App.showLogin();
              }
              App.pollHealth();
              App.toast('success', 'Account removed', `${roll} and its cached data were deleted from this computer.`);
            } catch (err) {
              App.setButtonLoading(btn, false);
              App.toastApiError(err, 'Could not remove account');
            }
          },
        },
      ],
    });
  };
})();
