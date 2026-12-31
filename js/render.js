/* AUS Tracker — pure render helpers. All dynamic text is escaped. */
(function () {
  'use strict';

  const App = window.AUS;
  const { esc, icon } = App;

  const statusLabel = (status) => ({ safe: 'Safe', warning: 'Watch', critical: 'At risk', neutral: 'No data' }[status] || 'No data');
  const pctClass = (status) => (status === 'safe' ? 'is-good' : status === 'warning' ? 'is-warn' : status === 'critical' ? 'is-bad' : '');

  App.emptyHtml = ({ iconName = 'inbox', title = '', text = '', action = '', actionLabel = '' }) => `
    <div class="empty">
      <span class="empty-icon">${icon(iconName)}</span>
      <strong>${esc(title)}</strong>
      <span>${esc(text)}</span>
      ${action ? `<button class="btn btn-outline btn-sm" type="button" data-action="${esc(action)}">${esc(actionLabel)}</button>` : ''}
    </div>`;

  // ---------------------------------------------------------------------
  // Target calculator (also re-rendered on slider input)
  // ---------------------------------------------------------------------
  App.calcGridHtml = (summary) => {
    const o = summary.overall;
    const t = summary.target;
    const has = summary.stats.hasAttendance;

    let skipValue = '—';
    let skipDesc = 'No classes recorded yet';
    if (has) {
      if (o.percentage >= t) {
        skipValue = o.canSkip != null ? String(o.canSkip) : '—';
        skipDesc = o.canSkip > 0 ? `classes you can still miss at ${t}%` : 'none — you are right on the line';
      } else {
        skipValue = '0';
        skipDesc = `you are below ${t}% — don't skip class`;
      }
    }

    let needValue = '—';
    let needDesc = 'No classes recorded yet';
    if (has) {
      if (o.mustAttend === 0) {
        needValue = '0';
        needDesc = `you are already at or above ${t}%`;
      } else if (o.mustAttend == null) {
        needValue = '—';
        needDesc = `${t}% is out of reach this semester`;
      } else {
        needValue = String(o.mustAttend);
        needDesc = `classes in a row to reach ${t}%`;
      }
    }

    const current = has ? App.fmtPct(o.percentage) : '—';
    const statusText = has ? statusLabel(o.status) : 'Pending';
    const heldText = has ? `${o.attended} of ${o.held} classes attended` : 'Waiting for the portal report';

    return `
      <div class="calc-cell">
        <span class="k">CAN SKIP</span>
        <span class="v ${has && o.percentage >= t ? 'is-good' : has ? 'is-bad' : ''}" id="calcSkip">${esc(skipValue)}</span>
        <span class="d" id="calcSkipDesc">${esc(skipDesc)}</span>
      </div>
      <div class="calc-cell">
        <span class="k">MUST ATTEND</span>
        <span class="v ${has && o.mustAttend === 0 ? 'is-good' : has ? (o.mustAttend == null ? 'is-bad' : 'is-warn') : ''}" id="calcNeed">${esc(needValue)}</span>
        <span class="d" id="calcNeedDesc">${esc(needDesc)}</span>
      </div>
      <div class="calc-cell">
        <span class="k">CURRENT</span>
        <span class="v ${pctClass(o.status)}" id="calcCurrent">${esc(current)}</span>
        <span class="d" id="calcCurrentDesc">${esc(statusText)} · ${esc(heldText)}</span>
      </div>`;
  };

  App.calcMsgHtml = (summary) => {
    const o = summary.overall;
    const has = summary.stats.hasAttendance;
    const text = has
      ? `<strong>${summary.target}% target:</strong> ${esc(o.advice)}.`
      : 'Sync your account (or open the demo) to see how many classes you can skip and how many you must attend.';
    return `${icon('target')}<span>${text}</span>`;
  };

  App.riskBodyHtml = (summary) => {
    const t = summary.target;
    if (!summary.stats.hasAttendance) {
      return `<div class="all-good">${icon('info')}<div><strong>Attendance report pending.</strong> There are no subject rows to check yet. As soon as the portal publishes the report, subjects below ${t}% will be listed here first.</div></div>`;
    }
    const atRisk = summary.subjects
      .filter((s) => s.held > 0 && s.percentage < t)
      .sort((a, b) => a.percentage - b.percentage);
    if (!atRisk.length) {
      const noData = summary.subjects.filter((s) => s.held === 0).length;
      return `<div class="all-good">${icon('check')}<div><strong>All clear.</strong> Every subject with recorded classes is at or above ${t}%.${noData ? ` ${noData} subject${noData === 1 ? '' : 's'} had no classes recorded yet.` : ''}</div></div>`;
    }
    return `<div class="risk-list">${atRisk
      .map((s) => {
        const sub = s.mustAttend != null ? `${s.adviceShort} · ${s.attended}/${s.held}` : `${s.attended}/${s.held} held`;
        return `<div class="risk-row">
          <div class="risk-main">
            <span class="risk-name">${esc(s.subject)}</span>
            <span class="risk-sub">${esc(sub)}</span>
          </div>
          <span class="risk-pct ${s.percentage >= t - 10 ? 'is-warn' : ''}">${esc(App.fmtPct(s.percentage))}</span>
        </div>`;
      })
      .join('')}</div>`;
  };

  App.calcHtml = (summary) => {
    const t = Math.round(summary.target);
    const rangePct = ((t - App.TARGET_MIN) / (App.TARGET_MAX - App.TARGET_MIN)) * 100;
    const presets = [65, 75, 85].map((p) => `<button class="range-preset ${p === t ? 'is-active' : ''}" type="button" data-target="${p}">${p}%</button>`).join('');
    return `
      <div class="calc" id="calcCard">
        <div class="calc-head">
          <div class="calc-title">
            <h2><span class="sr-only">Target planner </span>Target</h2>
            <p>Choose the attendance target you need to stay above. The numbers update as you move it.</p>
          </div>
          <div class="calc-target"><span>TARGET</span><strong id="calcTargetBadge">${t}%</strong></div>
        </div>
        <div class="range-row">
          <span class="range-end">${App.TARGET_MIN}%</span>
          <input class="range" id="targetRange" type="range" min="${App.TARGET_MIN}" max="${App.TARGET_MAX}" step="1" value="${t}" aria-label="Attendance target percentage" style="--range-pct:${rangePct}%">
          <span class="range-end">${App.TARGET_MAX}%</span>
        </div>
        <div class="range-presets">
          ${presets}
        </div>
        <div class="calc-grid" id="calcGrid">${App.calcGridHtml(summary)}</div>
        <p class="calc-msg" id="calcMsg">${App.calcMsgHtml(summary)}</p>
      </div>`;
  };

  // ---------------------------------------------------------------------
  // Bunk impact (next class / next two classes)
  // ---------------------------------------------------------------------
  App.bunkImpactHtml = (snapshot) => {
    const bi = snapshot && snapshot.bunkImpact;
    if (!bi || !bi.available || !Array.isArray(bi.scenarios) || !bi.scenarios.length) return '';
    const t = bi.target;
    const signed = (value) => {
      const n = Number(value);
      if (!Number.isFinite(n) || n === 0) return '0';
      return `${n > 0 ? '−' : '+'}${App.fmtNum(Math.abs(n))}`;
    };
    const needLine = (sc) => {
      const b = sc.before || {};
      const a = sc.after || {};
      if (b.mustAttend == null || a.mustAttend == null) return '';
      if (b.mustAttend === 0 && a.mustAttend === 0) {
        return `Still above ${t}% · spare skips ${b.canSkip == null ? '—' : b.canSkip} → ${a.canSkip == null ? '—' : a.canSkip}`;
      }
      return `Classes to attend for ${t}%: ${b.mustAttend} → ${a.mustAttend}`;
    };
    const cases = bi.scenarios
      .map((sc) => {
        const classes = Array.isArray(sc.classes) ? sc.classes : [];
        const first = classes[0] || {};
        const second = classes[1];
        const title =
          sc.count === 1
            ? `${first.dayShort || ''} ${first.start || ''} · ${first.name || 'Class'}`.trim()
            : `${first.dayShort || ''} ${first.start || ''} ${first.name || 'Class'}${second ? ` + ${second.dayShort || ''} ${second.start || ''} ${second.name || 'Class'}` : ''}`.trim();
        const meta =
          sc.count === 1
            ? [first.code, first.time, first.room, first.type].filter(Boolean).join(' · ')
            : `Next ${sc.count} classes on your timetable`;
        const before = sc.before || {};
        const after = sc.after || {};
        const drop = Number(sc.drop) || 0;
        const subjectRows = (Array.isArray(sc.subjects) ? sc.subjects : [])
          .map((s) => {
            const sb = s.before || {};
            const sa = s.after || {};
            let extra = '';
            if (sb.mustAttend != null && sa.mustAttend != null) {
              const delta = sa.mustAttend - sb.mustAttend;
              if (delta > 0) extra = ` · attend +${delta} for ${t}%`;
              else if (delta === 0 && sb.canSkip != null && sa.canSkip != null && sa.canSkip < sb.canSkip) {
                extra = ` · spare skips ${sb.canSkip} → ${sa.canSkip}`;
              }
            }
            return `<div class="bi-subject">
              <span class="bi-subject-name">${esc(s.name || s.subject || s.code || 'Subject')}</span>
              <span class="bi-subject-nums">${esc(App.fmtPct(sb.percentage))} → ${esc(App.fmtPct(sa.percentage))} <b>(${esc(signed(s.drop))} pp)</b>${esc(extra)}</span>
            </div>`;
          })
          .join('');
        return `<div class="bi-case" data-count="${esc(sc.count)}">
          <div class="bi-case-head">
            <span class="bi-badge">${sc.count === 1 ? 'BUNK 1 CLASS' : 'BUNK 2 CLASSES'}</span>
            <span class="bi-drop">${drop > 0 ? `−${esc(App.fmtNum(drop))} pp` : '0 pp'}</span>
          </div>
          <div class="bi-class">
            <strong>${esc(title)}</strong>
            <span>${esc(meta)}</span>
          </div>
          <div class="bi-math">
            <span class="bi-pct">${esc(App.fmtPct(before.percentage))} → ${esc(App.fmtPct(after.percentage))}</span>
            <span class="bi-count">${esc(before.attended)} / ${esc(before.held)} → ${esc(after.attended)} / ${esc(after.held)} attended</span>
            ${needLine(sc) ? `<span class="bi-need">${esc(needLine(sc))}</span>` : ''}
          </div>
          ${subjectRows ? `<div class="bi-subjects">${subjectRows}</div>` : ''}
        </div>`;
      })
      .join('');
    return `<article class="info-card bunk-impact" id="bunkImpactCard">
      <div class="bi-head">
        <div>
          <h3>If you bunk the next class</h3>
          <p class="card-sub">What each class you skip does to your attendance, starting with the next one on your timetable.</p>
        </div>
        <span class="bi-when">${esc(bi.nowTime || '')} IST</span>
      </div>
      <div class="bi-grid">${cases}</div>
      <p class="bi-note">Assumes the class is held and you are marked absent. A bunk adds to held without changing attended, so your percentage drops immediately.</p>
    </article>`;
  };

  // ---------------------------------------------------------------------
  // Overview panel
  // ---------------------------------------------------------------------
  App.overviewHtml = (snapshot, summary) => {
    const target = summary.target;
    const sourceLabel =
      snapshot.source === 'demo'
        ? 'Demo data (sample)'
        : snapshot.source === 'portal-cached'
          ? 'Cached attendance + live profile'
          : snapshot.source === 'portal-partial'
            ? 'Portal partial sync'
            : snapshot.source === 'portal-live'
              ? 'AUS ECAP portal (live)'
              : '—';

    const rows = summary.subjects.length;
    const marksSem = summary.stats.marks.semesters;
    const synced = snapshot.syncedAt ? `${App.formatDateTime(snapshot.syncedAt)} (${App.formatRelative(snapshot.syncedAt)})` : '—';

    return `
      ${App.calcHtml(summary)}
      ${App.todayBriefHtml(snapshot)}
      ${App.bunkImpactHtml(snapshot)}
      <div class="overview-grid">
        <article class="info-card">
          <h3>Below target</h3>
          <p class="card-sub" id="riskSub">Subjects under ${target}% right now, lowest first.</p>
          <div id="riskBody">${App.riskBodyHtml(summary)}</div>
        </article>
        <article class="info-card">
          <h3>Sync details</h3>
          <p class="card-sub">What this snapshot is made of.</p>
          <dl class="sync-facts">
            <div><dt>SOURCE</dt><dd>${esc(sourceLabel)}</dd></div>
            <div><dt>LAST SYNC</dt><dd>${esc(synced)}</dd></div>
            <div><dt>ATTENDANCE ROWS</dt><dd>${rows} subject${rows === 1 ? '' : 's'}${summary.stats.hasAttendance ? '' : ' · pending'}</dd></div>
            <div><dt>MARKS LOADED</dt><dd>${marksSem ? `${marksSem} semester${marksSem === 1 ? '' : 's'}` : 'Not available yet'}</dd></div>
          </dl>
        </article>
      </div>`;
  };

  // ---------------------------------------------------------------------
  // Attendance panel
  // ---------------------------------------------------------------------
  App.subjectRowHtml = (s) => {
    const status = s.status || 'neutral';
    let pill = 'NO DATA';
    if (s.held > 0) {
      if (status === 'safe') pill = s.canSkip > 0 ? `SKIP ${s.canSkip}` : 'ON TRACK';
      else if (s.mustAttend != null) pill = `ATTEND ${s.mustAttend}`;
      else pill = 'OUT OF REACH';
    }
    return `
      <div class="subject-row st-${esc(status)}">
        <div class="subject-main">
          <h3 class="subject-name">${esc(s.subject)}</h3>
          <div class="subject-sub">
            <span>${s.attended} attended</span>
            <span>${s.absent} missed</span>
            <span>${s.held} held</span>
          </div>
          <div class="subject-bar" aria-hidden="true"><span style="width:${Math.max(0, Math.min(100, s.percentage))}%"></span></div>
        </div>
        <div class="subject-side">
          <span class="subject-pct">${s.held > 0 ? esc(App.fmtPct(s.percentage)) : '—'}</span>
          <span class="subject-pill">${esc(pill)}</span>
        </div>
        ${s.held > 0 ? `<p class="subject-advice">${esc(s.advice)}</p>` : ''}
      </div>`;
  };

  App.attendanceHtml = (snapshot, summary) => {
    const t = summary.target;
    if (!summary.subjects.length) {
      const pending = !summary.stats.hasAttendance;
      return App.emptyHtml({
        iconName: 'calendar',
        title: pending ? 'No attendance report yet' : 'No subject rows in the report',
        text: pending
          ? 'The AUS portal is not exposing the attendance report right now. Overall attendance, today/yesterday views and subject rows will appear here as soon as it does — profile and marks are still synced.'
          : 'The portal returned an overall total but no subject-wise rows. Sync again later, or check the ECAP portal directly.',
        action: 'refresh',
        actionLabel: snapshot.demo ? 'REFRESH DEMO' : 'SYNC NOW',
      });
    }
    const sorted = [...summary.subjects].sort((a, b) => a.percentage - b.percentage);
    return `
      <div class="block-head">
        <h2 class="block-title">Subject-wise attendance</h2>
        <span class="block-note">${sorted.length} subject${sorted.length === 1 ? '' : 's'} · target ${t}%</span>
      </div>
      <div class="legend" aria-hidden="true">
        <span><i class="lg-safe"></i>Safe · at or above ${t}%</span>
        <span><i class="lg-warning"></i>Watch · within 10 points</span>
        <span><i class="lg-critical"></i>At risk · more than 10 points below</span>
      </div>
      <div class="subject-list">${sorted.map((s) => App.subjectRowHtml(s)).join('')}</div>`;
  };

  // ---------------------------------------------------------------------
  // Today / yesterday panel
  // ---------------------------------------------------------------------
  const DAY_STATUS_CLASS = {
    present: 'is-present',
    absent: 'is-absent',
    upcoming: 'is-upcoming',
    ongoing: 'is-ongoing',
    unmarked: 'is-neutral',
  };

  function dayClassRowHtml(c) {
    const cls = DAY_STATUS_CLASS[c.status] || 'is-neutral';
    const meta = [c.code, c.room, c.type].filter(Boolean).join(' · ');
    const bunkPill = c.bunk && (c.status === 'upcoming' || c.status === 'ongoing')
      ? '<span class="day-bunk" title="There is enough spare-absence buffer in this subject to bunk this class and stay at your target.">BUNK</span>'
      : '';
    const title =
      c.status === 'unmarked'
        ? 'No attendance change was recorded for this class in the sync data.'
        : c.status === 'upcoming'
          ? 'This class has not started yet.'
          : c.status === 'ongoing'
            ? 'This class is in progress.'
            : c.status === 'present'
              ? 'Marked present in the attendance change for this class.'
              : 'Marked absent in the attendance change for this class.';
    return `<div class="day-row day-row-class ${cls}" title="${esc(title)}">
      <span class="day-time"><strong>${esc(c.start || '')}</strong><em>${esc(c.end || '')}</em></span>
      <span class="day-subject"><strong>${esc(c.name || c.subject || 'Class')}</strong>${meta ? `<span class="day-meta">${esc(meta)}</span>` : ''}</span>
      <span class="day-state-wrap">${bunkPill}<span class="day-state ${cls}">${esc(c.label || String(c.status || '').toUpperCase())}</span></span>
    </div>`;
  }

  function daySummaryBadge(view) {
    const s = view.summary || {};
    if (Number(s.held) > 0) {
      const cls = s.percentage == null ? '' : s.percentage >= 75 ? 'is-good' : s.percentage >= 65 ? 'is-warn' : 'is-bad';
      return `<span class="day-overall ${cls}">${esc(s.present)}/${esc(s.held)} present · ${esc(App.fmtPct(s.percentage))}</span>`;
    }
    if (Number(s.total) > 0) {
      return `<span class="day-overall is-neutral">${esc(s.total)} class${Number(s.total) === 1 ? '' : 'es'}</span>`;
    }
    return '';
  }

  function syncStamp(view) {
    const at = view.baselineAt ? new Date(view.baselineAt) : null;
    if (at && Number.isFinite(at.getTime())) {
      try {
        const date = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Kolkata',
          weekday: 'short',
          day: 'numeric',
          month: 'short',
        }).format(at);
        const time = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }).format(at);
        return `${time} IST on ${date.replace(/^(\w+) (\d+) (\w+)$/, '$1, $2 $3')}`;
      } catch (_) {}
    }
    return view.baselineTime ? `${view.baselineTime} IST` : '';
  }

  function daySourceNote(view) {
    if (!view || !view.available) return '';
    if (view.offDay) return '';
    if (view.source === 'portal') return 'From the portal’s attendance report for this date.';
    if (view.source === 'tracked') {
      if (view.partial && view.baselineTime) {
        const when = view.isToday ? 'today' : 'this day';
        return `Calculated from the change since the first sync ${when} at ${view.baselineTime} IST — a class that had already started then is only marked when later classes do not use up the change.`;
      }
      return 'Calculated from your timetable and the attendance change since the last sync before this day.';
    }
    const stamp = syncStamp(view);
    if (view.dataReason === 'no-baseline') {
      if (!view.isToday) {
        if (stamp) {
          return `The first sync was at ${stamp} — after ${view.dayName || 'this day'}’s classes had already started, so they cannot be split into PRESENT / ABSENT. A full day is tracked once a sync is saved before its first class.`;
        }
        return 'No sync was saved before this day began, so its classes cannot be split into PRESENT / ABSENT. A full day is tracked once a sync is saved before its first class.';
      }
      if (view.baselineTime) {
        return `First sync for today was at ${view.baselineTime} IST. Sync again after classes so the change can be split into PRESENT / ABSENT.`;
      }
      return 'No earlier sync exists before this day, so the portal’s cumulative totals cannot be split into individual classes yet.';
    }
    if (view.dataReason === 'no-sync-yet') {
      return view.isToday
        ? 'No sync has been recorded for today yet. Sync again after classes are marked.'
        : 'No sync was recorded during this day, so its classes cannot be split into PRESENT / ABSENT.';
    }
    // A partial baseline with no usable delta (all zero): the first sync of
    // the window landed after this day's classes had already happened.
    if (view.partial) {
      if (!view.isToday) {
        const when = stamp ? ` at ${stamp}` : '';
        return `The first sync for this account was${when} — after ${view.dayName || 'this day'}’s classes had already happened, so they cannot be split into PRESENT / ABSENT. A full day is tracked once a sync is saved before its first class.`;
      }
      if (view.baselineTime) {
        return `First sync for today was at ${view.baselineTime} IST. Sync again after classes so the change can be split into PRESENT / ABSENT.`;
      }
    }
    return 'No attendance change has been recorded for this day yet.';
  }

  // ---------------------------------------------------------------------
  // Today brief (Overview) and bunk planner
  // ---------------------------------------------------------------------

  /** One-line "today so far" card shown on the Overview tab. */
  App.todayBriefHtml = (snapshot) => {
    const tv = snapshot.todayView;
    if (!tv || !tv.available) return '';
    const dateText = App.formatLongDate(tv.date) || tv.date || '';
    const shortDate = dateText.replace(/^[A-Za-z]+,\s*/, '');
    const kicker = `TODAY · ${shortDate.toUpperCase()}${tv.nowTime ? ` · ${tv.nowTime} IST` : ''}`;
    if (tv.offDay) {
      const rest = tv.restDay || null;
      const offTitle = rest && rest.kind === 'holiday'
        ? `${rest.label} holiday — no classes today`
        : 'Free day — no classes scheduled';
      return `<article class="today-brief">
        <div class="today-brief-copy">
          <span class="today-brief-kicker">${esc(kicker)}</span>
          <strong class="today-brief-title">${esc(offTitle)}</strong>
        </div>
      </article>`;
    }
    const s = tv.summary || {};
    const held = Number(s.held) || 0;
    const pending = (Number(s.upcoming) || 0) + (Number(s.ongoing) || 0);
    const unmarked = Number(s.unmarked) || 0;
    const total = Number(s.total) || 0;
    const bunk = tv.bunk || {};
    const parts = [`${total} class${total === 1 ? '' : 'es'} today`];
    if (pending) parts.push(`${pending} still to come`);
    if (unmarked) parts.push(`${unmarked} not marked yet`);
    if (held && !pending && !unmarked) parts.push('all marked');

    const title = held
      ? `<span class="today-num is-present">${esc(s.present)}</span> attended<span class="today-brief-sep">·</span><span class="today-num is-absent">${esc(s.absent)}</span> absent`
      : 'No class marked yet today';
    let bunkLine = '';
    const bunkBuffers = bunk && Array.isArray(bunk.buffers) ? bunk.buffers.length : 0;
    const hasAttendance = bunk && bunk.hasAttendance !== undefined
      ? Boolean(bunk.hasAttendance)
      : Boolean(bunk && (bunk.hasData || bunkBuffers > 0));
    if (bunk && bunk.reason !== 'not-today') {
      if (!hasAttendance || bunk.reason === 'no-attendance') {
        bunkLine = `<span class="today-brief-bunk is-neutral">Bunk plan loads with the attendance report</span>`;
      } else if (!bunk.totalClasses) {
        bunkLine = `<span class="today-brief-bunk is-neutral">${bunkBuffers ? `${bunkBuffers} subject${bunkBuffers === 1 ? '' : 's'} with spare absences` : 'No classes left today'}</span>`;
      } else if (bunk.totalBunkable > 0) {
        bunkLine = `<span class="today-brief-bunk is-good">Can bunk ${esc(bunk.totalBunkable)} of ${esc(bunk.totalClasses)} remaining today</span>`;
      } else {
        bunkLine = `<span class="today-brief-bunk is-bad">Attend all ${esc(bunk.totalClasses)} remaining today</span>`;
      }
    }
    const reason = !tv.hasData && tv.baselineTime
      ? `First sync today at ${tv.baselineTime} IST — sync again after classes are marked.`
      : !tv.hasData
        ? 'Sync again after classes so today’s attendance can be marked.'
        : '';
    return `<article class="today-brief">
      <div class="today-brief-copy">
        <span class="today-brief-kicker">${esc(kicker)}</span>
        <strong class="today-brief-title">${title}</strong>
        <span class="today-brief-sub">${esc(parts.join(' · '))}${reason ? ` — ${esc(reason)}` : ''}</span>
      </div>
      <div class="today-brief-side">
        ${bunkLine}
        <button class="btn btn-outline btn-sm" type="button" data-goto-tab="today">TODAY’S CLASSES</button>
      </div>
    </article>`;
  };

  /** Bunk planner: how many of today's remaining classes and which subjects can be missed. */
  App.bunkCardHtml = (tv) => {
    const bunk = tv && tv.bunk;
    if (!tv || !tv.available || tv.offDay || !bunk || bunk.reason === 'not-today') return '';
    const t = bunk.target != null ? bunk.target : 75;
    const items = Array.isArray(bunk.items) ? bunk.items : [];
    const buffers = Array.isArray(bunk.buffers) ? bunk.buffers : [];
    const totalClasses = Number(bunk.totalClasses) || 0;
    const totalBunkable = Number(bunk.totalBunkable) || 0;
    const hasAttendance = bunk.hasAttendance !== undefined
      ? Boolean(bunk.hasAttendance)
      : Boolean(bunk.hasData) || buffers.length > 0;

    let title;
    let badge;
    let badgeTone;
    if (!hasAttendance || bunk.reason === 'no-attendance') {
      title = 'Bunk plan waits for the attendance report';
      badge = 'NO DATA';
      badgeTone = 'is-nodata';
    } else if (!totalClasses) {
      title = "Today's classes are done";
      badge = 'DAY COMPLETE';
      badgeTone = 'is-nodata';
    } else if (totalBunkable > 0) {
      title = `You can bunk ${totalBunkable} of ${totalClasses} remaining class${totalClasses === 1 ? '' : 'es'} today`;
      badge = `${totalBunkable} BUNKABLE`;
      badgeTone = 'is-bunkable';
    } else {
      title = `Attend all ${totalClasses} remaining class${totalClasses === 1 ? '' : 'es'} today`;
      badge = 'NO BUNKS LEFT';
      badgeTone = 'is-must';
    }

    const rows = items
      .map((it) => {
        const cls = it.state === 'bunkable' ? 'is-bunkable' : it.state === 'nodata' ? 'is-nodata' : 'is-must';
        const verdict =
          it.state === 'nodata' ? 'NO DATA' : it.canBunk > 0 ? `BUNK ${it.canBunk}` : 'ATTEND ALL';
        const slots = (it.classes || [])
          .map(
            (c) =>
              `<span class="bunk-slot ${c.bunk ? 'is-bunk' : 'is-attend'}"><b>${esc(c.start || '')}</b>${esc(c.bunk ? 'BUNK' : 'ATTEND')}${c.status === 'ongoing' ? ' · NOW' : ''}</span>`
          )
          .join('');
        const pctText =
          it.percentage == null
            ? 'no attendance yet'
            : `${it.attended}/${it.held} · ${App.fmtPct(it.percentage)}${it.buffer ? ` · buffer ${it.buffer}` : ''}`;
        return `<div class="bunk-row ${cls}">
          <div class="bunk-main">
            <strong class="bunk-name">${esc(it.name || it.code || 'Subject')}</strong>
            <span class="bunk-meta">${esc([it.code, pctText].filter(Boolean).join(' · '))}</span>
          </div>
          <div class="bunk-slots">${slots}</div>
          <span class="bunk-verdict ${cls}">${esc(verdict)}</span>
        </div>`;
      })
      .join('');

    let bufferBlock;
    if (buffers.length) {
      bufferBlock = `<div class="bunk-buffers">
        <span class="bunk-buffers-label">SPARE ABSENCES · SEMESTER</span>
        ${buffers
          .map(
            (b) =>
              `<span class="bunk-buffer-chip" title="${esc(`${b.name || b.code || ''} — ${b.attended}/${b.held} at ${App.fmtPct(b.percentage)}. Can miss ${b.buffer} more class${b.buffer === 1 ? '' : 'es'} and stay at ${t}%.`)}"><strong>${esc(b.shortName || b.name || b.code || '')}</strong> can bunk ${esc(b.buffer)}</span>`
          )
          .join('')}
      </div>`;
    } else if (hasAttendance) {
      bufferBlock = `<div class="bunk-buffers">
        <span class="bunk-buffers-label">SPARE ABSENCES · SEMESTER</span>
        <span class="bunk-buffer-empty">No subject has spare absences at ${esc(t)}% right now — every subject needs to attend to reach the target.</span>
      </div>`;
    } else {
      bufferBlock = '';
    }

    const note = !hasAttendance
      ? 'Sync once classes are marked to load the bunk plan.'
      : !totalClasses && buffers.length
        ? `All of today's classes are done. These are your semester spare absences at ${t}% — new class-by-class bunks will load with tomorrow's timetable.`
        : `Bunks use your ${t}% target. A class can be bunked only when its subject has a spare absence left, and only classes that haven't started yet are listed.`;

    return `<article class="bunk-card">
      <div class="bunk-head">
        <div>
          <span class="bunk-kicker">CAN WE BUNK TODAY? · TARGET ${esc(t)}%</span>
          <h3 class="bunk-title">${esc(title)}</h3>
        </div>
        <span class="bunk-verdict ${badgeTone}">${esc(badge)}</span>
      </div>
      ${rows ? `<div class="bunk-list">${rows}</div>` : ''}
      ${bufferBlock}
      <p class="bunk-note">${esc(note)}</p>
    </article>`;
  };

  App.dayCardHtml = (label, view, kind, hasOverallAttendance) => {
    const data = view || {};
    const fullDate = App.formatLongDate(data.date) || '';
    const dateText = fullDate.replace(/^[A-Za-z]+,\s*/, '');
    const dayName = data.dayName ? ` · ${data.dayName}` : '';

    // New shape: class-by-class view built by src/today.js.
    if (Array.isArray(data.classes)) {
      const classes = data.classes;
      const rows = classes.map(dayClassRowHtml).join('');
      let body = '';
      if (!data.available) {
        body = `<p class="day-empty">${esc(
          hasOverallAttendance
            ? 'Your timetable has not been loaded yet. Sync again to fetch it from ECAP.'
            : 'The portal is not publishing attendance or the timetable yet, so this day cannot be read.'
        )}</p>`;
      } else if (data.offDay) {
        const rest = data.restDay || null;
        body = rest && rest.kind === 'holiday'
          ? `<p class="day-empty">No classes scheduled — ${esc(rest.label)} holiday.</p>`
          : `<p class="day-empty">No classes scheduled — ${esc(data.dayName || 'this day')} is a free day on your timetable.</p>`;
      } else {
        const note = daySourceNote(data);
        body = `<div class="day-list">${rows}</div>${note ? `<p class="day-source">${esc(note)}</p>` : ''}`;
      }
      return `
        <article class="day-card${data.isToday ? ' is-today' : ''}">
          <div class="day-head">
            <div>
              <h3>${esc(label)}<span class="day-name">${esc(dayName)}</span></h3>
              <span class="day-date">${esc(dateText || 'Date not set')}</span>
            </div>
            ${daySummaryBadge(data)}
          </div>
          ${body}
        </article>`;
    }

    // Legacy shape (snapshots saved before the timetable existed).
    const subjects = Array.isArray(data.subjects) ? data.subjects : [];
    const rows = subjects
      .map((s) => {
        const held = Number(s.held) || 0;
        const attended = Number(s.attended) || 0;
        let cls = 'is-neutral';
        let word = held > 0 ? `${attended}/${held}` : 'No data';
        if (held > 0 && attended >= held) {
          cls = 'is-present';
          word = 'PRESENT';
        } else if (held > 0 && attended === 0) {
          cls = 'is-absent';
          word = 'ABSENT';
        } else if (held > 0) {
          cls = 'is-neutral';
          word = `PARTIAL ${attended}/${held}`;
        }
        return `<div class="day-row">
          <span class="day-subject">${esc(s.subject)}</span>
          <span class="day-state ${cls}">${esc(word)}</span>
        </div>`;
      })
      .join('');
    const overallBadge = data.overall && Number(data.overall.held) > 0
      ? `<span class="day-overall">${data.overall.attended}/${data.overall.held} · ${esc(App.fmtPct(data.overall.percentage))}</span>`
      : '';
    let emptyText = '';
    if (!subjects.length) {
      if (!hasOverallAttendance) emptyText = 'The portal is not publishing the attendance report yet, so this day cannot be read.';
      else if (kind === 'today') emptyText = 'No classes recorded for today yet. If you had class today, the portal may not have posted attendance for it.';
      else emptyText = 'No classes recorded for yesterday — it may have been a holiday, or the portal has not posted it.';
    }
    return `
      <article class="day-card">
        <div class="day-head">
          <div>
            <h3>${esc(label)}</h3>
            <span class="day-date">${esc(dateText || 'Date not set')}</span>
          </div>
          ${overallBadge}
        </div>
        ${subjects.length ? `<div class="day-list">${rows}</div>` : `<p class="day-empty">${esc(emptyText)}</p>`}
      </article>`;
  };

  App.todayHtml = (snapshot, summary) => {
    const att = snapshot.attendance || {};
    const has = summary.stats.hasAttendance;
    const tv = snapshot.todayView || null;
    const yv = snapshot.yesterdayView || null;
    const todayData = tv || att.today || {};
    const yesterdayData = yv || att.yesterday || {};
    const s = (tv && tv.summary) || {};
    const bunk = (tv && tv.bunk) || {};
    const bunkChip =
      tv && tv.available && !tv.offDay && bunk.reason !== 'not-today' && bunk.totalClasses > 0
        ? bunk.totalBunkable > 0
          ? `<span class="today-chip is-bunk"><i></i><strong>${esc(bunk.totalBunkable)}</strong> can bunk today</span>`
          : `<span class="today-chip is-bunk is-none"><i></i><strong>0</strong> bunkable · attend all</span>`
        : '';
    const chips = tv && tv.available && !tv.offDay
      ? `<div class="today-chips">
          <span class="today-chip is-present"><i></i><strong>${esc(s.present || 0)}</strong> attended today</span>
          <span class="today-chip is-absent"><i></i><strong>${esc(s.absent || 0)}</strong> absent today</span>
          <span class="today-chip is-upcoming"><i></i><strong>${esc((s.upcoming || 0) + (s.ongoing || 0))}</strong> upcoming</span>
          ${s.unmarked ? `<span class="today-chip is-neutral"><i></i><strong>${esc(s.unmarked)}</strong> not marked</span>` : ''}
          ${bunkChip}
        </div>`
      : '';
    const note = snapshot.demo
      ? 'Sample data: these are example classes. For a connected account, each class is calculated from your ECAP timetable and the attendance change between syncs.'
      : 'The AUS portal’s day-wise attendance report is currently broken, so each class is calculated from your timetable plus the change in your subject attendance between syncs. Keep auto-sync on so every class gets marked.';
    return `
      <div class="block-head">
        <h2 class="block-title">Today’s classes</h2>
        <span class="block-note">${esc(tv && tv.nowTime ? `IST · ${tv.nowTime}` : 'class by class')}</span>
      </div>
      ${chips}
      ${App.bunkCardHtml(tv)}
      <div class="today-grid">
        ${App.dayCardHtml('Today', todayData, 'today', has)}
        ${App.dayCardHtml('Yesterday', yesterdayData, 'yesterday', has)}
      </div>
      <p class="today-note">${icon('info')}<span>${esc(note)}</span></p>`;
  };

  // ---------------------------------------------------------------------
  // Timetable panel
  // ---------------------------------------------------------------------
  App.timetableHtml = (snapshot) => {
    const schedule = snapshot.schedule;
    const days = schedule && Array.isArray(schedule.days) ? schedule.days.filter((d) => d && Array.isArray(d.classes)) : [];
    const rawPeriods = schedule && Array.isArray(schedule.periods) ? schedule.periods : [];
    if (!days.length) {
      return App.emptyHtml({
        iconName: 'calendar',
        title: 'Timetable not loaded yet',
        text: 'Sync again to fetch your weekly timetable from ECAP (CHOOSE TIMETABLE). If the portal does not return one for your account, this tab stays empty rather than guessing a schedule.',
        action: 'refresh',
        actionLabel: snapshot.demo ? 'REFRESH DEMO' : 'SYNC AGAIN',
      });
    }
    const periods = rawPeriods.map((p, i) =>
      p && typeof p === 'object'
        ? { period: Number(p.period) || i + 1, label: p.label || `P${i + 1}`, time: p.time || '' }
        : { period: i + 1, label: String(p || `P${i + 1}`), time: '' }
    );
    const today = (snapshot.todayView && snapshot.todayView.dayName) || App.localDayName();
    const maxPeriod = Math.max(
      periods.length ? Math.max(...periods.map((p) => p.period)) : 0,
      ...days.map((d) => Math.max(0, ...d.classes.map((c, i) => (c && typeof c === 'object' ? Number(c.period) || i + 1 : i + 1))))
    );
    const width = Math.max(1, maxPeriod);
    const headers = Array.from({ length: width }, (_, i) => {
      const p = periods.find((x) => x.period === i + 1);
      const label = p ? p.label : `P${i + 1}`;
      const time = p && p.time ? `<em>${esc(p.time)}</em>` : '';
      return `<th><span>${esc(label)}</span>${time}</th>`;
    }).join('');
    const rows = days
      .map((d) => {
        const isToday = String(d.day || '').toLowerCase() === today.toLowerCase();
        const byPeriod = new Map();
        d.classes.forEach((c, i) => {
          if (c && typeof c === 'object') byPeriod.set(Number(c.period) || i + 1, c);
          else if (c != null) byPeriod.set(i + 1, String(c));
        });
        const cells = Array.from({ length: width }, (_, i) => {
          const raw = byPeriod.get(i + 1);
          if (raw == null) return `<td class="${isToday ? 'is-today ' : ''}break-slot">—</td>`;
          if (typeof raw === 'object') {
            const title = [raw.subject || raw.name, raw.time, raw.room, raw.faculty].filter(Boolean).join(' · ');
            const short = raw.shortName || raw.code || raw.name || 'Class';
            const sub = [raw.room, raw.type].filter(Boolean).join(' · ');
            return `<td class="${isToday ? 'is-today' : ''} slot-class" title="${esc(title)}"><strong>${esc(short)}</strong>${sub ? `<span>${esc(sub)}</span>` : ''}</td>`;
          }
          const text = String(raw).trim();
          const isEmpty = !text || /^[-–—]+$/.test(text);
          if (isEmpty) return `<td class="${isToday ? 'is-today ' : ''}break-slot">—</td>`;
          if (/^(break|lunch|recess)$/i.test(text)) return `<td class="${isToday ? 'is-today ' : ''}break-slot">${esc(text)}</td>`;
          return `<td class="${isToday ? 'is-today' : ''}">${esc(text)}</td>`;
        }).join('');
        return `<tr><td class="day-cell">${esc(d.day)}${isToday ? ' · TODAY' : ''}</td>${cells}</tr>`;
      })
      .join('');
    const clock = (value) => {
      if (value == null || value === '') return '';
      const n = Number(value);
      if (Number.isFinite(n)) return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(Math.round(n) % 60).padStart(2, '0')}`;
      return String(value).trim();
    };
    const periodInfo = (i) => {
      const p = periods.find((x) => x.period === i);
      return p || { period: i, label: `P${i}`, time: '' };
    };
    // Narrow screens cannot fit an 8-column table; show readable day cards
    // instead of clipping P6/P7 behind a hidden horizontal scroll.
    const mobileDays = days
      .map((d) => {
        const isToday = String(d.day || '').toLowerCase() === today.toLowerCase();
        const items = [];
        d.classes.forEach((raw, i) => {
          if (raw == null) return;
          const period = raw && typeof raw === 'object' ? Number(raw.period) || i + 1 : i + 1;
          const p = periodInfo(period);
          if (raw && typeof raw === 'object') {
            const name = raw.name || raw.subject || raw.shortName || raw.code || 'Class';
            if (!name) return;
            const range = raw.time || [clock(raw.start), clock(raw.end)].filter(Boolean).join(' – ');
            const dash = range.split(/\s*[–—-]\s*/);
            const start = clock(raw.start) || dash[0] || '';
            const end = clock(raw.end) || dash[1] || '';
            const meta = [raw.code, raw.type, raw.room].filter(Boolean).join(' · ');
            items.push({
              label: p.label || `P${period}`,
              time: p.time || '',
              start,
              end,
              name,
              meta,
              faculty: App.displayName(raw.faculty),
              title: [raw.subject || raw.name, range, raw.room, raw.faculty].filter(Boolean).join(' · '),
            });
            return;
          }
          const text = String(raw).trim();
          if (!text || /^[-–—]+$/.test(text) || /^(break|lunch|recess)$/i.test(text)) return;
          const dash = String(p.time || '').split(/\s*[–—-]\s*/);
          items.push({
            label: p.label || `P${period}`,
            time: p.time || '',
            start: dash[0] || '',
            end: dash[1] || '',
            name: text,
            meta: '',
            faculty: '',
            title: [text, p.time].filter(Boolean).join(' · '),
          });
        });
        const body = items.length
          ? items
              .map(
                (it) => `<div class="ttm-row" title="${esc(it.title)}">
                  <div class="ttm-time">
                    <strong>${esc(it.start || it.label)}</strong>
                    ${it.end ? `<em>${esc(it.end)}</em>` : it.start ? `<em>${esc(it.label)}</em>` : ''}
                  </div>
                  <div class="ttm-body">
                    <strong>${esc(it.name)}</strong>
                    ${it.meta ? `<span>${esc(it.meta)}</span>` : ''}
                    ${it.faculty ? `<span class="ttm-faculty">${esc(it.faculty)}</span>` : ''}
                  </div>
                </div>`
              )
              .join('')
          : '<p class="ttm-empty">No classes scheduled.</p>';
        return `<section class="ttm-day${isToday ? ' is-today' : ''}">
          <header class="ttm-head">
            <h3>${esc(d.day || 'Day')}</h3>
            ${isToday ? '<span class="ttm-today">TODAY</span>' : ''}
            <span class="ttm-count">${items.length} class${items.length === 1 ? '' : 'es'}</span>
          </header>
          <div class="ttm-rows">${body}</div>
        </section>`;
      })
      .join('');
    const hasTodayRow = days.some((d) => String(d.day || '').toLowerCase() === today.toLowerCase());
    const note = snapshot.demo
      ? 'Sample weekly timetable for the demo.'
      : hasTodayRow
        ? 'Weekly timetable read from ECAP (CHOOSE TIMETABLE). Today’s row is highlighted; hover or tap a class for the full name, time, room and faculty.'
        : `Weekly timetable read from ECAP (CHOOSE TIMETABLE). Today (${today}) is a free day — no classes scheduled; hover or tap a class for the full name, time, room and faculty.`;
    return `
      <div class="block-head">
        <h2 class="block-title">Weekly timetable</h2>
        <span class="block-note">${days.length} days · ${width} periods</span>
      </div>
      <div class="table-wrap">
        <table class="schedule-table tt-table">
          <thead><tr><th>DAY</th>${headers}</tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="tt-mobile" aria-label="Weekly timetable by day">${mobileDays}</div>
      <p class="today-note">${icon('calendar')}<span>${esc(note)}</span></p>`;
  };

  // ---------------------------------------------------------------------
  // Marks panel
  // ---------------------------------------------------------------------
  App.marksHtml = (snapshot, summary) => {
    const marks = snapshot.marks || {};
    const sems = Array.isArray(marks.semesters) ? marks.semesters : [];
    if (!sems.length) {
      return App.emptyHtml({
        iconName: 'book',
        title: 'No marks loaded yet',
        text: "The portal's marks page has not returned any semester results in this snapshot. Attendance is unaffected — sync again later to retry the marks and CGPA pages.",
        action: 'refresh',
        actionLabel: snapshot.demo ? 'REFRESH DEMO' : 'SYNC NOW',
      });
    }
    const ms = summary.stats.marks;
    const cgpa = ms.cgpa || (snapshot.profile && snapshot.profile.cgpa) || '—';
    const strip = `
      <div class="marks-strip">
        <div class="marks-stat"><span class="k">CGPA</span><span class="v accent">${esc(cgpa)}</span></div>
        <div class="marks-stat"><span class="k">CREDITS EARNED</span><span class="v">${esc(ms.creditsEarned)}</span></div>
        <div class="marks-stat"><span class="k">COURSES PASSED</span><span class="v">${esc(ms.passed)}<span style="font-size:.62em;color:var(--muted);font-weight:700"> / ${esc(ms.totalCourses)}</span></span></div>
        <div class="marks-stat"><span class="k">BACKLOGS</span><span class="v ${ms.failed ? 'is-bad' : ''}">${esc(ms.failed)}</span></div>
      </div>`;

    const cards = sems
      .map((sem) => {
        const courses = Array.isArray(sem.courses) ? sem.courses : [];
        const rows = courses
          .map((c) => {
            const grade = String(c.grade || '—').toUpperCase();
            const fail = /^(F|RA)$/.test(grade) || c.result === 'F';
            const top = /^(O|A\+|A|S)$/.test(grade) && !fail;
            const credits = Number(c.credits) || 0;
            const pts = !fail && c.gradePoints != null ? ` · ${esc(c.gradePoints)} grade pts` : '';
            return `<div class="course-row">
              <div class="course-main">
                <span class="course-name">${esc(c.name || 'Course')}</span>
                <span class="course-code">${esc(c.code || '—')}${pts}${fail ? ' · BACKLOG' : ''}</span>
              </div>
              <span class="grade-badge ${fail ? 'is-fail' : top ? 'is-top' : ''}" title="Result: ${esc(c.result || '—')}">${esc(grade)}</span>
              <span class="course-credits"${fail ? ' title="The portal lists 0 earned credits for a backlog until it is cleared."' : ''}>${esc(credits)}${fail ? ' earned ' : ' '}cr</span>
            </div>`;
          })
          .join('');
        return `<section class="sem-card">
          <div class="sem-head">
            <h3>${esc(sem.name || 'Semester')}</h3>
            <span class="sem-sgpa">${sem.sgpa ? `SGPA ${esc(sem.sgpa)}` : `${courses.length} COURSE${courses.length === 1 ? '' : 'S'}`}</span>
          </div>
          ${rows || '<div class="course-row"><span class="course-name">No courses listed for this semester.</span></div>'}
        </section>`;
      })
      .join('');

    return `
      <div class="block-head">
        <h2 class="block-title">Academic record</h2>
        <span class="block-note">${sems.length} semester${sems.length === 1 ? '' : 's'} · ${ms.totalCourses} courses</span>
      </div>
      ${strip}
      ${cards}`;
  };
})();
