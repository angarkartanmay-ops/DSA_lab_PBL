(function () {
  'use strict';

  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const FIRST_HOUR = 8, LAST_HOUR = 18;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const S = {
    students: [],
    sid: null,
    profile: null,
    all: [],          // every course, for pickers and the record
    stab: 'plan',
    courses: [],
    code: null,
    dept: '',
    year: '',
    graph: null,
    hover: -1,
    regPick: null,
    regOptions: [],
    regIndex: -1,
    online: null,
    failures: 0,
    view: 'students',
    bench: null,
    picked: new Set(),
    renderKeys: {}
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[c]);
  }

  function fmt(n) {
    return Number(n).toLocaleString('en-US');
  }

  function capitalize(s) {
    return s ? s[0].toUpperCase() + s.slice(1) : s;
  }

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function hh(h) {
    return String(h).padStart(2, '0') + ':00';
  }

  function slot(c) {
    return c.days + ', ' + hh(c.start) + '-' + hh(c.start + c.len);
  }

  function dept(code) {
    return 'd-' + code.slice(0, 2);
  }

  function initials(name) {
    return name.split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  }

  class ApiError extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
    }
  }

  async function api(method, path, body, timeoutMs) {
    const opts = { method, headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs || 6000);
    opts.signal = ctrl.signal;
    let res;
    try {
      res = await fetch(path, opts);
    } catch (e) {
      S.failures++;
      if (S.failures >= 2) setOnline(false);
      throw new ApiError('Server not responding', 0);
    } finally {
      clearTimeout(timer);
    }
    S.failures = 0;
    setOnline(true);
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) throw new ApiError((data && data.error) || res.statusText, res.status);
    return data;
  }

  function setOnline(ok) {
    if (S.online === ok) return;
    const wasDown = S.online === false;
    S.online = ok;
    $('#conn').className = 'conn ' + (ok ? 'ok' : 'down');
    $('#conn-text').textContent = ok ? 'Connected' : 'Reconnecting';
    $('#banner').hidden = ok;
    document.body.classList.toggle('offline', !ok);
    if (ok && wasDown) {
      toast('Connection restored.');
      refreshAll();
    }
  }

  function toast(message, kind) {
    const el = document.createElement('div');
    el.className = 'toast' + (kind ? ' toast-' + kind : '');
    el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    el.textContent = message;
    const box = $('#toasts');
    box.appendChild(el);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 250);
    }, kind === 'error' ? 6000 : 3500);
  }

  function failed(e) {
    toast(e.status === 0 ? 'Server not responding.' : capitalize(e.message) + '.', 'error');
  }

  // Dialogs remember focus, trap Tab and close on Escape.
  const openDialogs = [];

  function focusables(el) {
    return $$('button, select, input, [tabindex="0"]', el).filter(x => !x.disabled && x.offsetParent !== null);
  }

  function openDialog(el, first) {
    openDialogs.push({ el, prev: document.activeElement });
    el.hidden = false;
    const target = first || focusables(el)[0];
    if (target) setTimeout(() => target.focus(), 0);
  }

  function closeDialog(el) {
    const i = openDialogs.findIndex(d => d.el === el);
    if (i < 0) return;
    const { prev } = openDialogs.splice(i, 1)[0];
    el.hidden = true;
    if (el.onclose) el.onclose();
    if (prev && document.contains(prev)) prev.focus();
  }

  function topDialog() {
    return openDialogs.length ? openDialogs[openDialogs.length - 1].el : null;
  }

  function trapTab(e) {
    const el = topDialog();
    if (!el || e.key !== 'Tab') return;
    const items = focusables(el);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { last.focus(); e.preventDefault(); }
    else if (!e.shiftKey && document.activeElement === last) { first.focus(); e.preventDefault(); }
    else if (!el.contains(document.activeElement)) { first.focus(); e.preventDefault(); }
  }

  function confirmAction(title, text, yes) {
    const el = $('#confirm-modal');
    $('#confirm-title').textContent = title;
    $('#confirm-text').textContent = text;
    $('#confirm-yes').textContent = yes;
    return new Promise(resolve => {
      let answer = false;
      el.onclose = () => { el.onclose = null; resolve(answer); };
      $('#confirm-yes').onclick = () => { answer = true; closeDialog(el); };
      $('#confirm-no').onclick = () => closeDialog(el);
      openDialog(el, $('#confirm-no'));
    });
  }

  // Only touch the DOM when the markup changed, and keep keyboard focus.
  function render(el, html) {
    if (S.renderKeys[el.id] === html) return;
    S.renderKeys[el.id] = html;
    const active = document.activeElement;
    const key = active && el.contains(active) ? active.dataset.key : null;
    el.innerHTML = html;
    if (key) {
      const again = el.querySelector('[data-key="' + CSS.escape(key) + '"]');
      if (again) again.focus();
    }
  }

  function seatsHtml(c) {
    const full = c.enrolled >= c.capacity;
    return '<span class="seats"><span class="seats-bar' + (full ? ' full' : '') + '"><i style="width:' +
      Math.min(100, c.enrolled / c.capacity * 100).toFixed(0) + '%"></i></span><span class="num">' + c.enrolled + '/' + c.capacity +
      '</span></span>' + (c.waiting ? '<span class="badge badge-wait">' + c.waiting + ' waiting</span>' : '');
  }

  async function loadSummary() {
    let s;
    try { s = await api('GET', '/api/summary', undefined, 2500); } catch (e) { return; }
    render($('#summary'), '<dt>Students</dt><dd>' + s.students + '</dd><dt>Courses</dt><dd>' + s.courses +
      '</dd><dt>Seats taken</dt><dd>' + s.seatsTaken + ' / ' + s.seats + '</dd><dt>Waitlisted</dt><dd>' + s.waiting + '</dd>');
  }

  async function loadAllCourses() {
    try { S.all = await api('GET', '/api/courses'); } catch (e) { /* retried by the next refresh */ }
  }

  // Student list.
  async function loadStudents() {
    const q = $('#student-q').value.trim();
    try {
      S.students = await api('GET', '/api/students' + (q ? '?q=' + encodeURIComponent(q) : ''));
    } catch (e) {
      return;
    }
    renderStudents();
    if (!S.sid && S.students.length) await selectStudent(S.students[S.students.length - 1].id);
    else if (!S.sid) showNoStudent(true);
  }

  function renderStudents() {
    $('#student-count').textContent = S.students.length;
    if (!S.students.length) {
      render($('#student-list'), '<p class="empty">No student matches. Clear the search or add one.</p>');
      return;
    }
    let html = '';
    [1, 2, 3, 4].forEach(y => {
      const group = S.students.filter(s => s.year === y);
      if (!group.length) return;
      html += '<div class="group-label">Year ' + y + '</div>' + group.map(s =>
        '<button class="row" data-sid="' + esc(s.id) + '" data-key="s-' + esc(s.id) + '" aria-current="' + (s.id === S.sid) + '">' +
        '<span class="avatar">' + esc(initials(s.name)) + '</span>' +
        '<span class="main"><span class="title">' + esc(s.name) + '</span><span class="sub">' + esc(s.id) + ', ' + s.credits + ' credits now</span>' +
        '<span class="mini" title="' + s.passed + ' of ' + s.total + ' credits passed"><i style="width:' + (s.total ? s.passed / s.total * 100 : 0).toFixed(0) + '%"></i></span></span>' +
        (s.waiting ? '<span class="badge badge-wait">' + s.waiting + ' waiting</span>' : '') + '</button>').join('');
    });
    render($('#student-list'), html);
  }

  function showNoStudent(none) {
    $('#no-student').hidden = !none;
    $('#work').hidden = none;
  }

  async function selectStudent(id) {
    S.sid = id;
    renderStudents();
    clearPick();
    await loadProfile();
  }

  async function loadProfile() {
    if (!S.sid) return;
    let p;
    try {
      p = await api('GET', '/api/students/' + encodeURIComponent(S.sid));
    } catch (e) {
      if (e.status === 404) { S.sid = null; await loadStudents(); }
      return;
    }
    showProfile(p);
  }

  function showProfile(p) {
    S.profile = p;
    showNoStudent(false);
    renderHead(p);
    renderPlan(p);
    renderTimetable(p);
    renderEnrolled(p);
    renderEligible(p);
    renderRecord(p);
  }

  function renderHead(p) {
    const g = p.progress, pct = v => (g.total ? v / g.total * 100 : 0).toFixed(1);
    render($('#profile-head'),
      '<span class="avatar">' + esc(initials(p.name)) + '</span><div><h1>' + esc(p.name) + '</h1><div class="sub">' +
      esc(p.id) + ', year ' + p.year + ', ' + p.credits + ' of ' + p.maxCredits + ' credits this term</div></div>' +
      '<div class="degree"><div class="degree-bar" role="img" aria-label="' + g.passed + ' of ' + g.total + ' credits passed">' +
      '<i class="seg-passed" style="width:' + pct(g.passed) + '%"></i><i class="seg-current" style="width:' + pct(g.current) + '%"></i>' +
      '<i class="seg-planned" style="width:' + pct(g.planned) + '%"></i></div><div class="degree-key">' +
      '<span><i class="seg-passed"></i>' + g.passed + ' passed</span><span><i class="seg-current"></i>' + g.current + ' this term</span>' +
      '<span><i class="seg-planned"></i>' + g.planned + ' planned</span><span><i></i>' + g.unplanned + ' not planned</span>' +
      '<span>' + g.total + ' credits in the programme</span></div></div>');
  }

  // Semester planner.
  function termName(t) {
    return t === 1 ? 'Next term' : 'Term ' + t;
  }

  function block(c, extra, controls, draggable) {
    return '<div class="block ' + dept(c.code) + ' cr-' + c.credits + ' ' + (extra || '') + '"' +
      (draggable ? ' draggable="true" data-drag="' + esc(c.code) + '"' : '') + '>' +
      '<div class="block-top"><span>' + esc(c.code) + '</span><span>' + c.credits + ' cr</span></div>' +
      '<div class="block-title">' + esc(c.title) + '</div>' + (controls || '') + '</div>';
  }

  function termSelect(code, from, to, label, withRemove) {
    let opts = '<option value="">' + label + '</option>';
    for (let t = from; t <= to; t++) opts += '<option value="' + t + '">' + termName(t) + '</option>';
    if (withRemove) opts += '<option value="0">Take out of plan</option>';
    return '<select data-move="' + esc(code) + '" data-key="mv-' + esc(code) + '" aria-label="' + label + ' for ' + esc(code) + '">' + opts + '</select>';
  }

  function column(term, title, credits, max, body, cls) {
    return '<section class="term ' + cls + '"' + (term >= 0 ? ' data-term="' + term + '"' : '') + ' aria-label="' + title + '">' +
      '<header>' + title + '<span class="load"><span>' + credits + ' credits</span><span>of ' + max + '</span></span>' +
      '<span class="load-bar' + (credits > max ? ' over' : '') + '"><i style="width:' + Math.min(100, credits / max * 100).toFixed(0) +
      '%"></i></span></header><div class="cards-col">' + body + '</div></section>';
  }

  function renderPlan(p) {
    const plan = p.plan, max = plan.maxTerms, last = p.progress.lastTerm;
    const bad = new Set(plan.issues.map(i => i.course));
    const shown = Math.min(max, Math.max(3, last + 1));

    let board = column(-1, 'This term', p.credits, p.maxCredits,
      p.enrolled.map(c => block(c, '', '<div class="block-meta">' + esc(slot(c)) + '</div>')).join('') +
      p.waiting.map(w => block(w.course, 'locked', '<div class="block-meta">Waitlist position ' + w.position + '</div>')).join('') ||
      '<p class="hint">Nothing registered yet.</p>', 'now');

    for (let t = 1; t <= shown; t++) {
      const term = plan.terms[t - 1] || { credits: 0, courses: [] };
      board += column(t, termName(t), term.credits, p.maxCredits,
        term.courses.map(c => {
          let opts = '<option value="">Move to</option>';
          for (let k = 1; k <= max; k++) if (k !== t) opts += '<option value="' + k + '">' + termName(k) + '</option>';
          opts += '<option value="0">Take out of plan</option>';
          return block(c, bad.has(c.code) ? 'bad' : '', '<div class="block-meta">' + esc(slot(c)) + '</div><select data-move="' + esc(c.code) +
            '" data-key="mv-' + esc(c.code) + '" aria-label="Move ' + esc(c.code) + '">' + opts + '</select>', true);
        }).join('') || '<p class="hint">Drop a course here.</p>', term.courses.length ? '' : 'empty-term');
    }
    render($('#board'), board);

    const pool = plan.unplanned.slice().sort((a, b) => a.soonest - b.soonest || a.course.code.localeCompare(b.course.code));
    render($('#pool'), '<header><span>Not planned</span><span class="count">' + pool.length + '</span></header><div class="cards-col">' +
      (pool.map(u => {
        const c = u.course;
        if (!u.minTerm) return block(c, 'locked', '<div class="block-meta">Plan ' + esc(u.blockedBy.join(', ')) + ' first</div>');
        return block(c, '', '<div class="block-meta">Possible from ' + termName(u.minTerm).toLowerCase() + '</div>' +
          termSelect(c.code, u.minTerm, max, 'Add to term', false), true);
      }).join('') || '<p class="hint">Every remaining course has a term.</p>') + '</div>');

    let summary;
    const left = plan.unplanned.length + (plan.unplanned.length === 1 ? ' course' : ' courses');
    if (!plan.unplanned.length && !last) summary = 'Nothing left to plan.';
    else if (!last) summary = 'No plan yet. ' + left + ' to schedule.';
    else summary = 'Plan runs ' + last + ' term' + (last > 1 ? 's' : '') + ' ahead' +
      (plan.unplanned.length ? ', ' + left + ' still unplanned.' : ', covering every remaining course.');
    $('#plan-summary').textContent = summary;
    render($('#plan-issues'), plan.issues.length ? '<div class="issues"><b>This plan needs attention</b><ul>' +
      plan.issues.map(i => '<li>' + esc(capitalize(i.text)) + '</li>').join('') + '</ul></div>' : '');
  }

  async function planAction(body, done) {
    if (!S.sid) return;
    try {
      const p = await api('POST', '/api/students/' + encodeURIComponent(S.sid) + '/plan', body);
      showProfile(p);
      if (p.note) toast(capitalize(p.note) + '.', 'warn');
      else if (done) toast(done);
      loadLog();
    } catch (e) {
      failed(e);
      delete S.renderKeys.board;
      delete S.renderKeys.pool;
      if (S.profile) renderPlan(S.profile);
    }
  }

  function moveCourse(code, term) {
    if (term === 0) planAction({ action: 'remove', course: code });
    else planAction({ action: 'place', course: code, term });
  }

  function autoPlan() {
    const max = Number($('#plan-max').value);
    if (!Number.isInteger(max) || max < 6 || max > 22) { toast('Credits per term must be 6 to 22.', 'error'); return; }
    planAction({ action: 'auto', maxCredits: max }, 'Plan built for ' + S.profile.name + '.');
  }

  async function clearPlan() {
    if (!S.profile || !await confirmAction('Clear the plan?', 'Every planned term for ' + S.profile.name + ' is emptied.', 'Clear plan')) return;
    planAction({ action: 'clear' }, 'Plan cleared.');
  }

  function bindDragAndDrop() {
    const area = $('.plan-area');
    let dragging = null;
    const target = e => e.target.closest('[data-term]');
    const unmark = () => $$('.drop-ok', area).forEach(x => x.classList.remove('drop-ok'));
    area.addEventListener('dragstart', e => {
      const b = e.target.closest('[data-drag]');
      if (!b) return;
      dragging = b.dataset.drag;
      e.dataTransfer.setData('text/plain', dragging);
      e.dataTransfer.effectAllowed = 'move';
      b.classList.add('dragging');
    });
    area.addEventListener('dragend', e => {
      dragging = null;
      unmark();
      const b = e.target.closest('[data-drag]');
      if (b) b.classList.remove('dragging');
    });
    area.addEventListener('dragover', e => {
      const t = target(e);
      if (!dragging || !t) return;
      e.preventDefault();
      if (!t.classList.contains('drop-ok')) { unmark(); t.classList.add('drop-ok'); }
    });
    area.addEventListener('drop', e => {
      const t = target(e);
      if (!dragging || !t) return;
      e.preventDefault();
      const code = dragging, term = Number(t.dataset.term);
      const planned = S.profile.plan.terms.some(x => x.courses.some(c => c.code === code));
      const same = (S.profile.plan.terms[term - 1] || { courses: [] }).courses.some(c => c.code === code);
      unmark();
      if (same || (term === 0 && !planned)) return;
      moveCourse(code, term);
    });
    area.addEventListener('change', e => {
      const s = e.target.closest('[data-move]');
      if (s && s.value !== '') moveCourse(s.dataset.move, Number(s.value));
    });
  }

  // This term.
  function renderTimetable(p) {
    let html = '<div class="tt-day" style="grid-column:1"></div>' +
      DAYS.map((d, i) => '<div class="tt-day" style="grid-column:' + (i + 2) + '">' + d + '</div>').join('');
    const end = Math.max(LAST_HOUR, ...p.enrolled.map(c => c.start + c.len));
    const start = Math.min(FIRST_HOUR, ...p.enrolled.map(c => c.start));
    for (let h = start; h < end; h++) {
      const row = h - start + 2;
      html += '<div class="tt-hour" style="grid-row:' + row + '">' + hh(h) + '</div>';
      for (let d = 0; d < 5; d++) html += '<div class="tt-cell" style="grid-row:' + row + ';grid-column:' + (d + 2) + '"></div>';
    }
    p.enrolled.forEach(c => {
      for (let d = 0; d < 5; d++) {
        if (!(c.daysMask & (1 << d))) continue;
        html += '<button class="tt-class ' + dept(c.code) + '" data-drop="' + esc(c.code) + '" data-key="tt-' + esc(c.code) + d +
          '" style="grid-column:' + (d + 2) + ';grid-row:' + (c.start - start + 2) + ' / span ' + c.len +
          '" title="' + esc(c.code + ' ' + c.title + ', ' + slot(c)) + '. Click to drop."><b>' + esc(c.code) + '</b>' + esc(c.title) + '</button>';
      }
    });
    render($('#timetable'), html);
  }

  function renderEnrolled(p) {
    $('#term-summary').textContent = p.enrolled.length + ' enrolled, ' + p.waiting.length + ' waitlisted';
    if (!p.enrolled.length && !p.waiting.length) {
      render($('#enrolled-list'), '<p class="empty">Nothing yet. Register above.</p>');
      return;
    }
    const row = (c, badge, label) => '<tr><td>' + badge + '</td><td><b>' + esc(c.code) + '</b></td><td>' + esc(c.title) +
      '</td><td>' + esc(slot(c)) + '</td><td class="num right">' + c.credits + '</td><td class="right"><button class="btn btn-sm btn-quiet" data-drop="' +
      esc(c.code) + '" data-key="d-' + esc(c.code) + '">' + label + '</button></td></tr>';
    render($('#enrolled-list'), '<table><thead><tr><th>Status</th><th>Code</th><th>Title</th><th>Slot</th><th class="right">Credits</th><th></th></tr></thead><tbody>' +
      p.enrolled.map(c => row(c, '<span class="badge badge-ok">Enrolled</span>', 'Drop')).join('') +
      p.waiting.map(w => row(w.course, '<span class="badge badge-wait">Waitlist ' + w.position + '</span>', 'Leave')).join('') +
      '</tbody></table>');
  }

  function renderEligible(p) {
    $('#eligible-count').textContent = p.eligible.length;
    render($('#eligible'), p.eligible.length ? p.eligible.map(c =>
      '<button class="chip" data-pick="' + esc(c) + '" data-key="e-' + esc(c) + '">' + esc(c) + '</button>').join('')
      : '<p class="hint">Nothing open: prerequisites, clashes or the credit limit rule out the rest.</p>');
  }

  // Register box: trie-backed search, then a dry-run check.
  let searchTimer = null;

  function clearPick() {
    S.regPick = null;
    $('#reg-q').value = '';
    $('#btn-register').disabled = true;
    const pv = $('#reg-preview');
    pv.className = 'preview';
    pv.textContent = 'Pick a course to see whether this student can take it.';
    closeOptions();
  }

  function closeOptions() {
    $('#reg-options').hidden = true;
    $('#reg-q').setAttribute('aria-expanded', 'false');
    S.regIndex = -1;
  }

  async function searchCourses() {
    const q = $('#reg-q').value.trim();
    S.regPick = null;
    $('#btn-register').disabled = true;
    if (!q) { closeOptions(); return; }
    let list;
    try { list = await api('GET', '/api/courses?q=' + encodeURIComponent(q)); } catch (e) { return; }
    if ($('#reg-q').value.trim() !== q) return;
    S.regOptions = list.slice(0, 8);
    S.regIndex = S.regOptions.length ? 0 : -1;
    renderOptions();
  }

  function renderOptions() {
    const ul = $('#reg-options');
    ul.innerHTML = S.regOptions.length ? S.regOptions.map((c, i) =>
      '<li role="option" id="opt-' + i + '" data-i="' + i + '" aria-selected="' + (i === S.regIndex) + '"><span class="code">' + esc(c.code) +
      '</span><span>' + esc(c.title) + '</span><span class="hint" style="margin-left:auto">' + c.enrolled + '/' + c.capacity + '</span></li>').join('')
      : '<li class="hint">No course has a word starting like that.</li>';
    ul.hidden = false;
    $('#reg-q').setAttribute('aria-expanded', 'true');
    if (S.regIndex >= 0) $('#reg-q').setAttribute('aria-activedescendant', 'opt-' + S.regIndex);
  }

  async function pickCourse(code) {
    closeOptions();
    const c = S.all.find(x => x.code === code);
    S.regPick = code;
    $('#reg-q').value = code + (c ? ' ' + c.title : '');
    const pv = $('#reg-preview');
    try {
      const r = await api('POST', '/api/check', { student: S.sid, course: code });
      pv.className = 'preview ' + (r.wouldWait ? 'wait' : 'ok');
      pv.textContent = r.wouldWait
        ? 'Eligible, but the course is full: registering joins the waitlist (' + r.waiting + ' waiting, higher years first).'
        : 'Eligible, and a seat is free.';
      $('#btn-register').disabled = false;
    } catch (e) {
      pv.className = 'preview bad';
      pv.textContent = e.status === 0 ? 'Server not responding.' : capitalize(e.message) + '.';
      $('#btn-register').disabled = true;
    }
  }

  async function registerPicked() {
    if (!S.regPick || !S.sid) return;
    const btn = $('#btn-register'), code = S.regPick;
    btn.disabled = true;
    try {
      const r = await api('POST', '/api/register', { student: S.sid, course: code });
      toast(r.status === 'enrolled'
        ? S.profile.name + ' enrolled in ' + code + '.'
        : S.profile.name + ' joined the ' + code + ' waitlist at position ' + r.position + '.', r.status === 'enrolled' ? undefined : 'warn');
      clearPick();
      await refreshAll();
    } catch (e) {
      failed(e);
      btn.disabled = false;
    }
  }

  async function dropCourse(code) {
    const p = S.profile;
    const waiting = p.waiting.some(w => w.course.code === code);
    const ok = await confirmAction(waiting ? 'Leave the ' + code + ' waitlist?' : 'Drop ' + code + '?',
      waiting ? p.name + ' gives up their place in the queue.'
        : p.name + ' loses the seat. It goes to the first eligible student on the waitlist.',
      waiting ? 'Leave waitlist' : 'Drop course');
    if (!ok) return;
    try {
      const r = await api('POST', '/api/drop', { student: S.sid, course: code });
      let msg = r.left === 'waitlist' ? p.name + ' left the ' + code + ' waitlist.' : p.name + ' dropped ' + code + '.';
      if (r.promoted) msg += ' ' + r.promoted.name + ' moved in from the waitlist.';
      if (r.skipped.length) msg += ' Skipped: ' + r.skipped.map(s => s.name + ' (' + s.reason + ')').join(', ') + '.';
      toast(msg);
      await refreshAll();
    } catch (e) {
      failed(e);
    }
  }

  // Passed courses.
  function levelGroups() {
    return [1, 2, 3, 4].map(l => ({ level: l, courses: S.all.filter(c => Number(c.code[2]) === l) }))
      .filter(g => g.courses.length);
  }

  function renderRecord(p) {
    const done = new Set(p.completed);
    const taking = new Set(p.enrolled.map(c => c.code));
    const waiting = new Set(p.waiting.map(w => w.course.code));
    render($('#record'), levelGroups().map(g =>
      '<div class="panel"><h3>' + g.level + '00 level</h3>' + g.courses.map(c => {
        const missing = c.prereqs.filter(x => !done.has(x));
        let why = '', off = false;
        if (taking.has(c.code)) { why = 'Being taken this term'; off = true; }
        else if (waiting.has(c.code)) { why = 'On the waitlist'; off = true; }
        else if (!done.has(c.code) && missing.length) { why = 'Needs ' + missing.join(', '); off = true; }
        return '<label class="check-row' + (off ? ' off' : '') + '"><input type="checkbox" data-passed="' + esc(c.code) + '" data-key="r-' + esc(c.code) + '"' +
          (done.has(c.code) ? ' checked' : '') + (off ? ' disabled' : '') + '><span><b>' + esc(c.code) + '</b> ' + esc(c.title) +
          (why ? '<span class="why">' + esc(why) + '</span>' : '') + '</span></label>';
      }).join('') + '</div>').join(''));
  }

  async function setPassed(code, passed) {
    try {
      showProfile(await api('POST', '/api/students/' + encodeURIComponent(S.sid) + '/completed', { course: code, passed }));
      loadStudents();
      loadLog();
    } catch (e) {
      failed(e);
      delete S.renderKeys.record;
      renderRecord(S.profile);
    }
  }

  async function removeStudent() {
    const p = S.profile;
    if (!p || !await confirmAction('Remove ' + p.name + '?',
      'The record and plan are deleted and any seats go to the waitlists. This cannot be undone.', 'Remove student')) return;
    try {
      const r = await api('POST', '/api/students/' + encodeURIComponent(p.id) + '/remove');
      toast(p.name + ' removed.' + (r.promoted ? ' ' + r.promoted + ' student(s) moved in from waitlists.' : ''));
      S.sid = null;
      setStab('plan');
      await refreshAll();
    } catch (e) {
      failed(e);
    }
  }

  async function loadLog() {
    let log;
    try { log = await api('GET', '/api/log', undefined, 2500); } catch (e) { return; }
    render($('#log'), log.length ? log.slice(0, 60).map(e =>
      '<div class="log-row"><span class="log-kind k-' + esc(e.kind) + '">' + esc(capitalize(e.kind)) + '</span><span>' + esc(e.text) + '</span></div>').join('')
      : '<p class="empty">Changes made here are listed as they happen.</p>');
  }

  function setStab(name) {
    S.stab = name;
    $$('[data-stab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.stab === name)));
    ['plan', 'register', 'record', 'activity'].forEach(n => { $('#stab-' + n).hidden = n !== name; });
  }

  // Add student.
  function renderStudentPicker() {
    $('#sf-courses').innerHTML = levelGroups().map(g => '<h4>' + g.level + '00 level</h4>' + g.courses.map(c =>
      '<label class="check-row"><input type="checkbox" value="' + esc(c.code) + '"' + (S.picked.has(c.code) ? ' checked' : '') + '><span><b>' +
      esc(c.code) + '</b> ' + esc(c.title) + '</span></label>').join('')).join('');
    const credits = S.all.filter(c => S.picked.has(c.code)).reduce((n, c) => n + c.credits, 0);
    $('#sf-count').textContent = '(' + S.picked.size + ' courses, ' + credits + ' credits)';
  }

  // Ticking a course ticks everything it needs; unticking clears what needs it.
  function togglePicked(code, on) {
    const queue = [code];
    while (queue.length) {
      const cur = queue.shift();
      if (on === S.picked.has(cur)) continue;
      if (on) {
        S.picked.add(cur);
        const c = S.all.find(x => x.code === cur);
        if (c) queue.push(...c.prereqs);
      } else {
        S.picked.delete(cur);
        queue.push(...S.all.filter(x => x.prereqs.includes(cur)).map(x => x.code));
      }
    }
    const box = $('#sf-courses'), top = box.scrollTop;
    renderStudentPicker();
    box.scrollTop = top;
    const again = box.querySelector('input[value="' + code + '"]');
    if (again) again.focus({ preventScroll: true });
  }

  async function openStudentForm() {
    await loadAllCourses();
    $('#student-form').reset();
    $('#sf-error').hidden = true;
    S.picked = new Set();
    $$('#sf-year button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.y === '1')));
    renderStudentPicker();
    openDialog($('#student-modal'), $('#sf-name'));
  }

  function formYear() {
    return Number($('#sf-year button[aria-pressed="true"]').dataset.y);
  }

  async function submitStudent(e) {
    e.preventDefault();
    const err = $('#sf-error'), name = $('#sf-name').value.trim(), id = $('#sf-id').value.trim();
    err.hidden = true;
    if (!name) {
      err.textContent = 'Enter the student’s name.';
      err.hidden = false;
      $('#sf-name').focus();
      return;
    }
    const body = { name, year: formYear(), completed: Array.from(S.picked) };
    if (id) body.id = id;
    try {
      const p = await api('POST', '/api/students', body);
      closeDialog($('#student-modal'));
      $('#student-q').value = '';
      S.sid = p.id;
      setView('students');
      setStab('plan');
      showProfile(p);
      toast('Added ' + p.name + ' as ' + p.id + '. Plan their courses below.');
      await Promise.all([loadStudents(), loadSummary(), loadLog()]);
      const row = $('[data-sid="' + CSS.escape(p.id) + '"]');
      if (row) row.scrollIntoView({ block: 'nearest' });
    } catch (ex) {
      err.textContent = capitalize(ex.message) + '.';
      err.hidden = false;
    }
  }

  // Add course.
  async function openCourseForm() {
    await loadAllCourses();
    $('#course-form').reset();
    $('#cf-error').hidden = true;
    $$('#cf-days button').forEach(b => b.setAttribute('aria-pressed', 'false'));
    $('#cf-prereqs').innerHTML = S.all.map(c =>
      '<label class="check-row"><input type="checkbox" value="' + esc(c.code) + '"><span><b>' + esc(c.code) + '</b> ' + esc(c.title) + '</span></label>').join('');
    openDialog($('#course-modal'), $('#cf-code'));
  }

  async function submitCourse(e) {
    e.preventDefault();
    const err = $('#cf-error');
    const body = {
      code: $('#cf-code').value.trim().toUpperCase(),
      title: $('#cf-title').value.trim(),
      credits: Number($('#cf-credits').value),
      capacity: Number($('#cf-capacity').value),
      start: Number($('#cf-start').value),
      hours: Number($('#cf-hours').value),
      days: $$('#cf-days button[aria-pressed="true"]').map(b => b.dataset.d).join(''),
      prereqs: $$('#cf-prereqs input:checked').map(x => x.value)
    };
    err.hidden = true;
    const problem = !body.code ? 'Enter a course code.' : !body.title ? 'Enter a title.' : !body.days ? 'Pick at least one day.' : '';
    if (problem) {
      err.textContent = problem;
      err.hidden = false;
      return;
    }
    try {
      const d = await api('POST', '/api/courses', body);
      closeDialog($('#course-modal'));
      toast('Added ' + d.course.code + ' ' + d.course.title + '.');
      S.code = d.course.code;
      setView('catalog');
      await refreshAll();
    } catch (ex) {
      err.textContent = capitalize(ex.message) + '.';
      err.hidden = false;
    }
  }

  // Catalog view.
  async function loadCourses() {
    const q = $('#course-q').value.trim();
    const params = [];
    if (q) params.push('q=' + encodeURIComponent(q));
    if (S.dept) params.push('dept=' + S.dept);
    if (S.year) params.push('year=' + S.year);
    try {
      S.courses = await api('GET', '/api/courses' + (params.length ? '?' + params.join('&') : ''));
    } catch (e) {
      return;
    }
    $('#catalog-how').textContent = q ? 'Trie prefix search: every word you type must start a word in the code or title.'
      : S.dept ? 'In-order walk of the AVL tree between "' + S.dept + '" and "' + S.dept + '~": codes come out sorted.'
        : 'In-order walk of the AVL tree: codes come out sorted with no sorting step.';
    render($('#course-list'), S.courses.length ? S.courses.map(c =>
      '<button class="row" data-code="' + esc(c.code) + '" data-key="c-' + esc(c.code) + '" aria-current="' + (c.code === S.code) + '">' +
      '<span class="main"><span class="title"><span class="num">' + esc(c.code) + '</span> ' + esc(c.title) + '</span>' +
      '<span class="sub">' + esc(slot(c)) + ', ' + c.credits + ' credits</span></span><span class="side">' + seatsHtml(c) + '</span></button>').join('')
      : '<p class="empty">No course matches. Try fewer words or another filter.</p>');
    if (!S.code && S.courses.length) selectCourse(S.courses[0].code);
  }

  async function selectCourse(code) {
    S.code = code;
    $$('#course-list .row').forEach(r => r.setAttribute('aria-current', String(r.dataset.code === code)));
    await loadCourse();
  }

  async function loadCourse() {
    if (!S.code) return;
    let d;
    try { d = await api('GET', '/api/courses/' + encodeURIComponent(S.code)); } catch (e) { return; }
    const c = d.course;
    const chips = (list, attr, removable) => list.length ? '<div class="chips">' + list.map(x =>
      '<span class="chip" data-' + attr + '="' + esc(x) + '" tabindex="0" data-key="' + attr + x + '">' + esc(x) +
      (removable ? '<button class="x" data-unreq="' + esc(x) + '" aria-label="Remove ' + esc(x) + ' as a prerequisite" title="Remove prerequisite">&times;</button>' : '') +
      '</span>').join('') + '</div>' : '<p class="hint">None.</p>';
    const options = (S.graph ? S.graph.courses : []).filter(x => x.code !== c.code && !c.prereqs.includes(x.code))
      .map(x => '<option value="' + esc(x.code) + '">' + esc(x.code + ' ' + x.title) + '</option>').join('');
    const people = (list, wait) => list.length ? '<table><thead><tr>' + (wait ? '<th>#</th>' : '') +
      '<th>Student</th><th>ID</th><th>Year</th></tr></thead><tbody>' + list.map(p =>
      '<tr>' + (wait ? '<td class="num">' + p.position + '</td>' : '') + '<td><button class="btn btn-sm btn-ghost" data-open-student="' + esc(p.id) + '">' +
      esc(p.name) + '</button></td><td class="num">' + esc(p.id) + '</td><td>' + p.year + '</td></tr>').join('') + '</tbody></table>'
      : '<p class="empty">' + (wait ? 'Nobody is waiting.' : 'No one enrolled yet.') + '</p>';
    render($('#course-detail'),
      '<div class="detail-head"><div><span class="code">' + esc(c.code) + '</span><h1>' + esc(c.title) + '</h1></div>' +
      '<div class="cap-edit"><label class="field-inline" for="cap-input">Seats <input id="cap-input" type="number" min="' + Math.max(1, c.enrolled) +
      '" max="300" value="' + c.capacity + '"></label><button class="btn" id="cap-save" data-needs-server>Save</button></div></div>' +
      '<div class="facts"><div class="fact"><span>Seats taken</span><b>' + c.enrolled + ' / ' + c.capacity + '</b></div>' +
      '<div class="fact"><span>Waitlist</span><b>' + c.waiting + '</b></div><div class="fact"><span>Slot</span><b style="font-size:13px">' +
      esc(slot(c)) + '</b></div><div class="fact"><span>Credits and level</span><b>' + c.credits + ', level ' + c.level + '</b></div></div>' +
      '<div class="two"><div class="panel"><div class="panel-title"><h3>Requires</h3><span class="hint">direct prerequisites</span></div>' +
      chips(c.prereqs, 'course', true) + '<div class="cap-edit" style="margin-top:8px"><select id="req-add" aria-label="Course to require">' + options +
      '</select><button class="btn" id="req-add-btn" data-needs-server>Add prerequisite</button></div>' +
      '<p class="hint" style="margin-top:6px">All needed first: ' + (d.allPrereqs.length ? esc(d.allPrereqs.join(', ')) : 'none') + '</p></div>' +
      '<div class="panel"><div class="panel-title"><h3>Opens</h3><span class="hint">courses that list this one</span></div>' + chips(d.unlocks, 'course', false) + '</div></div>' +
      '<div class="two"><div class="panel"><div class="panel-title"><h3>Enrolled</h3><span class="hint">' + d.roster.length + ' students</span></div>' +
      people(d.roster, false) + '</div><div class="panel"><div class="panel-title"><h3>Waitlist</h3><span class="hint">higher year first, then earlier request</span></div>' +
      people(d.waitlist, true) + '</div></div>');
  }

  async function saveCapacity() {
    const cap = Number($('#cap-input').value);
    if (!Number.isInteger(cap) || cap < 1 || cap > 300) { toast('Seats must be a whole number from 1 to 300.', 'error'); return; }
    try {
      const r = await api('POST', '/api/courses/' + encodeURIComponent(S.code) + '/capacity', { capacity: cap });
      toast(S.code + ' now has ' + cap + ' seats' + (r.promoted ? '; ' + r.promoted + ' moved in from the waitlist.' : '.'));
      await refreshAll();
    } catch (e) {
      failed(e);
    }
  }

  async function changePrereq(action, requires) {
    try {
      S.graph = await api('POST', '/api/prereqs', { course: S.code, requires, action });
      toast(action === 'add' ? S.code + ' now requires ' + requires + '.' : S.code + ' no longer requires ' + requires + '. Undo is on the Curriculum view (U).');
      await refreshAll();
    } catch (e) {
      failed(e);
    }
  }

  async function undo() {
    try {
      S.graph = await api('POST', '/api/undo');
      toast('Last curriculum change undone.');
      await refreshAll();
    } catch (e) {
      failed(e);
    }
  }

  // Curriculum graph: columns by topological level, edges as curves.
  const gcv = $('#graph');
  let nodes = [];

  async function loadGraph() {
    try { S.graph = await api('GET', '/api/graph'); } catch (e) { return; }
    $('#btn-undo').disabled = !S.graph.canUndo;
    drawGraph();
  }

  function related(i) {
    const need = new Set(), opens = new Set();
    const walk = (start, dir, out) => {
      const queue = [start];
      while (queue.length) {
        const u = queue.shift();
        S.graph.edges.forEach(([req, c]) => {
          const next = dir === 'up' ? (c === u ? req : -1) : (req === u ? c : -1);
          if (next >= 0 && !out.has(next)) { out.add(next); queue.push(next); }
        });
      }
    };
    walk(i, 'up', need);
    walk(i, 'down', opens);
    return { need, opens };
  }

  function drawGraph() {
    const g = S.graph;
    if (!g || S.view !== 'graph') return;
    const dpr = window.devicePixelRatio || 1;
    const r = gcv.getBoundingClientRect();
    if (!r.width) return;
    gcv.width = Math.round(r.width * dpr);
    gcv.height = Math.round(r.height * dpr);
    const ctx = gcv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, r.width, r.height);
    const levels = Math.max(...g.courses.map(c => c.level));
    const colW = r.width / levels, w = Math.min(120, colW - 36), h = 34;
    nodes = [];
    for (let l = 1; l <= levels; l++) {
      const col = g.courses.map((c, i) => ({ c, i })).filter(x => x.c.level === l).sort((a, b) => a.c.code.localeCompare(b.c.code));
      const gap = Math.min(54, (r.height - 40) / Math.max(1, col.length));
      const top = (r.height - gap * col.length) / 2 + (gap - h) / 2;
      col.forEach((x, k) => { nodes[x.i] = { x: colW * (l - 1) + (colW - w) / 2, y: top + k * gap, w, h, c: x.c }; });
    }
    const hl = S.hover >= 0 ? related(S.hover) : null;
    const font = getComputedStyle(document.body).fontFamily;
    ctx.font = '600 11px ' + font;
    ctx.textAlign = 'center';
    ctx.fillStyle = cssVar('--faint');
    for (let l = 1; l <= levels; l++) ctx.fillText('Level ' + l, colW * (l - 0.5), 14);
    g.edges.forEach(([a, b]) => {
      const p = nodes[a], q = nodes[b];
      let color = cssVar('--line-strong'), lw = 1.2;
      if (hl) {
        if (b === S.hover || (hl.need.has(b) && hl.need.has(a))) { color = cssVar('--need'); lw = 2; }
        else if (a === S.hover || (hl.opens.has(a) && hl.opens.has(b))) { color = cssVar('--accent'); lw = 2; }
        else { ctx.globalAlpha = 0.25; }
      }
      const x1 = p.x + p.w, y1 = p.y + p.h / 2, x2 = q.x, y2 = q.y + q.h / 2, mx = (x1 + x2) / 2;
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.bezierCurveTo(mx, y1, mx, y2, x2, y2);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - 6, y2 - 3.5);
      ctx.lineTo(x2 - 6, y2 + 3.5);
      ctx.fill();
      ctx.globalAlpha = 1;
    });
    nodes.forEach((n, i) => {
      let border = cssVar('--line-strong'), fill = cssVar('--bg');
      if (hl) {
        if (i === S.hover) { border = cssVar('--fg'); }
        else if (hl.need.has(i)) border = cssVar('--need');
        else if (hl.opens.has(i)) border = cssVar('--accent');
        else ctx.globalAlpha = 0.3;
      }
      ctx.fillStyle = fill;
      ctx.strokeStyle = border;
      ctx.lineWidth = i === S.hover ? 2 : 1.2;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(n.x, n.y, n.w, n.h, 5) : ctx.rect(n.x, n.y, n.w, n.h);
      ctx.fill();
      ctx.stroke();
      const full = n.c.enrolled >= n.c.capacity;
      ctx.fillStyle = cssVar(full ? '--warn' : '--ok');
      ctx.fillRect(n.x + 6, n.y + n.h - 6, (n.w - 12) * Math.min(1, n.c.enrolled / n.c.capacity), 2);
      ctx.fillStyle = cssVar('--fg');
      ctx.font = '600 12px ' + cssVar('--mono');
      ctx.fillText(n.c.code, n.x + n.w / 2, n.y + 16);
      ctx.globalAlpha = 1;
    });
  }

  function graphHit(e) {
    const r = gcv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    return nodes.findIndex(n => n && x >= n.x && x <= n.x + n.w && y >= n.y && y <= n.y + n.h);
  }

  // Benchmark view.
  function lineChart(cv, series, xs, yLabel) {
    const dpr = window.devicePixelRatio || 1;
    const r = cv.getBoundingClientRect();
    cv.width = Math.round(r.width * dpr);
    cv.height = Math.round(r.height * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    const ys = series.flatMap(s => s.pts).filter(v => v > 0);
    const lo = Math.pow(10, Math.floor(Math.log10(Math.min(...ys)))), hi = Math.pow(10, Math.ceil(Math.log10(Math.max(...ys))));
    const pad = { l: 56, r: 12, t: 28, b: 36 }, pw = r.width - pad.l - pad.r, ph = r.height - pad.t - pad.b;
    const lx0 = Math.log10(xs[0]), lx1 = Math.log10(xs[xs.length - 1]);
    const X = v => pad.l + (Math.log10(v) - lx0) / (lx1 - lx0 || 1) * pw;
    const Y = v => pad.t + ph - (Math.log10(v) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo) || 1) * ph;
    g.font = '11px ' + getComputedStyle(document.body).fontFamily;
    g.strokeStyle = cssVar('--line');
    g.fillStyle = cssVar('--faint');
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    for (let v = lo; v <= hi * 1.001; v *= 10) {
      const y = Math.round(Y(v)) + 0.5;
      g.beginPath(); g.moveTo(pad.l, y); g.lineTo(pad.l + pw, y); g.stroke();
      g.fillText(v >= 1 ? fmt(v) : String(+v.toPrecision(1)), pad.l - 8, y);
    }
    g.textAlign = 'center';
    g.textBaseline = 'top';
    xs.forEach(v => g.fillText(v >= 1000 ? v / 1000 + 'k' : String(v), X(v), pad.t + ph + 6));
    g.fillStyle = cssVar('--muted');
    g.fillText('n (keys or titles)', pad.l + pw / 2, pad.t + ph + 20);
    g.save();
    g.translate(12, pad.t + ph / 2);
    g.rotate(-Math.PI / 2);
    g.textBaseline = 'middle';
    g.fillText(yLabel, 0, 0);
    g.restore();
    let lx = pad.l;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    series.forEach(s => {
      g.fillStyle = s.color;
      g.fillRect(lx, 9, 10, 4);
      g.fillStyle = cssVar('--muted');
      g.fillText(s.name, lx + 14, 11);
      lx += g.measureText(s.name).width + 28;
    });
    series.forEach(s => {
      g.strokeStyle = g.fillStyle = s.color;
      g.lineWidth = 2;
      g.beginPath();
      s.pts.forEach((v, i) => (i ? g.lineTo(X(xs[i]), Y(Math.max(v, lo))) : g.moveTo(X(xs[i]), Y(Math.max(v, lo)))));
      g.stroke();
      s.pts.forEach((v, i) => { g.beginPath(); g.arc(X(xs[i]), Y(Math.max(v, lo)), 3, 0, Math.PI * 2); g.fill(); });
    });
  }

  function drawBench() {
    const b = S.bench;
    if (!b || S.view !== 'bench') return;
    const xs = b.rows.map(r => r.n);
    lineChart($('#chart-height'), [
      { name: 'AVL tree', color: cssVar('--accent'), pts: b.rows.map(r => r.avlHeight) },
      { name: 'Plain BST', color: cssVar('--danger'), pts: b.rows.map(r => r.bstHeight) }
    ], xs, 'height (levels)');
    lineChart($('#chart-time'), [
      { name: 'AVL', color: cssVar('--accent'), pts: b.rows.map(r => r.avlMs) },
      { name: 'Plain BST', color: cssVar('--danger'), pts: b.rows.map(r => r.bstMs) },
      { name: 'Trie search', color: cssVar('--need'), pts: b.rows.map(r => r.trieMs) },
      { name: 'Scan titles', color: cssVar('--warn'), pts: b.rows.map(r => r.scanMs) }
    ], xs, 'ms');
  }

  function renderBench() {
    const b = S.bench, last = b.rows[b.rows.length - 1];
    $('#bc-height').textContent = last.avlHeight + ' vs ' + fmt(last.bstHeight);
    $('#bc-height-note').textContent = fmt(last.n) + ' keys: AVL stays near log2 n, the plain tree becomes a list';
    $('#bc-tree').textContent = Math.round(last.bstMs / last.avlMs) + '× faster';
    $('#bc-tree-note').textContent = last.avlMs.toFixed(1) + ' ms vs ' + fmt(Math.round(last.bstMs)) + ' ms for ' + fmt(last.n) + ' inserts and lookups';
    $('#bc-trie').textContent = Math.round(last.scanMs / Math.max(last.trieMs, 0.001)) + '× faster';
    $('#bc-trie-note').textContent = b.rows.every(r => r.agree) ? 'Identical matches in every run (' + fmt(last.hits) + ' at n = ' + fmt(last.n) + ')' : 'Results differed; see the table';
    $('#bench-table').innerHTML = '<table><thead><tr><th>n</th><th class="right">AVL height</th><th class="right">BST height</th><th class="right">AVL ms</th>' +
      '<th class="right">BST ms</th><th class="right">Trie ms</th><th class="right">Scan ms</th><th class="right">Matches</th></tr></thead><tbody>' +
      b.rows.map(r => '<tr><td class="num">' + fmt(r.n) + '</td><td class="num right">' + r.avlHeight + '</td><td class="num right">' + fmt(r.bstHeight) +
        '</td><td class="num right">' + r.avlMs.toFixed(2) + '</td><td class="num right">' + r.bstMs.toFixed(1) + '</td><td class="num right">' +
        r.trieMs.toFixed(3) + '</td><td class="num right">' + r.scanMs.toFixed(1) + '</td><td class="num right">' + fmt(r.hits) + (r.agree ? '' : ' (differs)') +
        '</td></tr>').join('') + '</tbody></table>';
    drawBench();
  }

  async function runBench() {
    const btn = $('#btn-bench');
    btn.disabled = true;
    btn.classList.add('is-loading');
    $('#bench-table').innerHTML = '<p class="empty">Running. The plain tree at 16,000 keys takes about a second.</p>';
    try {
      S.bench = await api('GET', '/api/benchmark?max=' + $('#bench-max').value, undefined, 60000);
      renderBench();
      toast('Benchmark finished.');
    } catch (e) {
      $('#bench-table').innerHTML = '<p class="empty">Benchmark failed: ' + esc(e.message) + '</p>';
      failed(e);
    } finally {
      btn.disabled = false;
      btn.classList.remove('is-loading');
    }
  }

  function bindGraph() {
    gcv.addEventListener('mousemove', e => {
      const i = graphHit(e);
      const tip = $('#graph-tip');
      if (i !== S.hover) { S.hover = i; drawGraph(); }
      gcv.style.cursor = i >= 0 ? 'pointer' : 'default';
      if (i < 0) { tip.hidden = true; return; }
      const c = S.graph.courses[i], rel = related(i);
      tip.innerHTML = '<b>' + esc(c.code) + '</b> ' + esc(c.title) + '<br><span class="hint">Needs ' + rel.need.size + ' course' +
        (rel.need.size === 1 ? '' : 's') + ' first, opens ' + rel.opens.size + '. Seats ' + c.enrolled + '/' + c.capacity + '.</span>';
      tip.hidden = false;
      const r = gcv.getBoundingClientRect();
      tip.style.left = Math.min(r.width - 270, e.clientX - r.left + 14) + 'px';
      tip.style.top = (e.clientY - r.top + 16) + 'px';
    });
    gcv.addEventListener('mouseleave', () => { S.hover = -1; $('#graph-tip').hidden = true; drawGraph(); });
    gcv.addEventListener('click', e => {
      const i = graphHit(e);
      if (i >= 0) { setView('catalog'); selectCourse(S.graph.courses[i].code); }
    });
  }

  // Shared.
  async function refreshAll() {
    await loadAllCourses();
    const jobs = [loadStudents(), loadLog(), loadGraph(), loadSummary()];
    if (S.sid) jobs.push(loadProfile());
    if (S.view === 'catalog') jobs.push(loadCourses(), loadCourse());
    await Promise.all(jobs);
  }

  function setView(view) {
    S.view = view;
    $$('.tab').forEach(t => t.setAttribute('aria-selected', String(t.dataset.view === view)));
    ['students', 'catalog', 'graph', 'bench'].forEach(v => { $('#view-' + v).hidden = v !== view; });
    if (view === 'catalog') { loadCourses(); loadCourse(); }
    if (view === 'graph') loadGraph();
    if (view === 'bench') drawBench();
  }

  function setTheme(theme, persist) {
    document.documentElement.dataset.theme = theme;
    if (persist) {
      try { localStorage.setItem('courseflow-theme', theme); } catch (e) { /* storage blocked */ }
    }
    $('#theme-icon').setAttribute('href', theme === 'dark' ? '#i-sun' : '#i-moon');
    $('#btn-theme').setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    drawGraph();
    drawBench();
  }

  function toggleTheme() {
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', true);
  }

  async function resetAll() {
    if (!await confirmAction('Reset all data?', 'Added students and courses, registrations and plans are discarded, and the catalog file is loaded again.', 'Reset')) return;
    try {
      await api('POST', '/api/reset');
      S.sid = null;
      S.code = null;
      setStab('plan');
      toast('Data reset to the catalog file.');
      await refreshAll();
    } catch (e) {
      failed(e);
    }
  }

  function stepList(sel, attr, dir, pick) {
    const rows = $$(sel);
    if (!rows.length) return;
    const cur = rows.findIndex(r => r.getAttribute('aria-current') === 'true');
    const next = rows[Math.max(0, Math.min(rows.length - 1, cur + dir))];
    pick(next.dataset[attr]);
    next.focus();
  }

  function onKey(e) {
    trapTab(e);
    const dlg = topDialog();
    if (e.key === 'Escape') {
      if (dlg) { closeDialog(dlg); e.preventDefault(); }
      else if (!$('#reg-options').hidden) closeOptions();
      else if (e.target.matches('input, select')) e.target.blur();
      return;
    }
    if (dlg || e.metaKey || e.ctrlKey || e.altKey || e.target.matches('input, select, textarea')) return;
    const k = e.key.toLowerCase();
    if (k >= '1' && k <= '4') setView(['students', 'catalog', 'graph', 'bench'][Number(k) - 1]);
    else if (k === 'n') { if (S.view === 'catalog') openCourseForm(); else openStudentForm(); }
    else if (k === '/') {
      const target = { students: '#student-q', catalog: '#course-q' }[S.view];
      if (target) $(target).focus();
    }
    else if (k === 'p') { setView('students'); setStab('plan'); }
    else if (k === 'r') { setView('students'); setStab('register'); $('#reg-q').focus(); }
    else if (k === 'a') { if (S.view === 'students' && S.profile) { setStab('plan'); autoPlan(); } }
    else if (k === 'j' || k === 'k') {
      const dir = k === 'j' ? 1 : -1;
      if (S.view === 'students') stepList('#student-list .row', 'sid', dir, selectStudent);
      else if (S.view === 'catalog') stepList('#course-list .row', 'code', dir, selectCourse);
    }
    else if (k === 'u') undo();
    else if (k === 't') toggleTheme();
    else if (k === '?') openDialog($('#help-modal'));
    else return;
    e.preventDefault();
  }

  function debounce(fn, ms) {
    let t = null;
    return () => { clearTimeout(t); t = setTimeout(fn, ms); };
  }

  async function heartbeat() {
    await loadSummary();
    setTimeout(heartbeat, 3000);
  }

  function bindStudentView() {
    $('#student-q').addEventListener('input', debounce(loadStudents, 150));
    $('#student-list').addEventListener('click', e => {
      const b = e.target.closest('[data-sid]');
      if (b) selectStudent(b.dataset.sid);
    });
    $$('[data-stab]').forEach(b => b.addEventListener('click', () => setStab(b.dataset.stab)));
    $('#btn-add-student').onclick = openStudentForm;
    $$('[data-add-student]').forEach(b => b.addEventListener('click', openStudentForm));
    $('#btn-auto').onclick = autoPlan;
    $('#btn-clear-plan').onclick = clearPlan;
    $('#btn-remove').onclick = removeStudent;
    $('#record').addEventListener('change', e => {
      const box = e.target.closest('[data-passed]');
      if (box) setPassed(box.dataset.passed, box.checked);
    });
    bindDragAndDrop();

    $('#reg-q').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(searchCourses, 120); });
    $('#reg-q').addEventListener('keydown', e => {
      const open = !$('#reg-options').hidden && S.regOptions.length;
      if (e.key === 'ArrowDown' && open) { S.regIndex = (S.regIndex + 1) % S.regOptions.length; renderOptions(); e.preventDefault(); }
      else if (e.key === 'ArrowUp' && open) { S.regIndex = (S.regIndex - 1 + S.regOptions.length) % S.regOptions.length; renderOptions(); e.preventDefault(); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        if (open && S.regIndex >= 0) pickCourse(S.regOptions[S.regIndex].code);
        else if (S.regPick && !$('#btn-register').disabled) registerPicked();
      }
    });
    $('#reg-options').addEventListener('mousedown', e => {
      const li = e.target.closest('[data-i]');
      if (li) { e.preventDefault(); pickCourse(S.regOptions[Number(li.dataset.i)].code); }
    });
    $('#reg-q').addEventListener('blur', () => setTimeout(closeOptions, 120));
    $('#btn-register').onclick = registerPicked;
  }

  function bindForms() {
    $('#student-form').addEventListener('submit', submitStudent);
    $('#sf-courses').addEventListener('change', e => togglePicked(e.target.value, e.target.checked));
    $('#sf-year').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b) $$('#sf-year button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    });
    $('#sf-typical').onclick = () => {
      S.picked = new Set(S.all.filter(c => Number(c.code[2]) < formYear()).map(c => c.code));
      Array.from(S.picked).forEach(code => {
        S.all.find(c => c.code === code).prereqs.forEach(p => S.picked.add(p));
      });
      renderStudentPicker();
    };
    $('#sf-none').onclick = () => { S.picked = new Set(); renderStudentPicker(); };

    $('#btn-add-course').onclick = openCourseForm;
    $('#course-form').addEventListener('submit', submitCourse);
    $('#cf-days').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b) b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
    });
    $('#cf-start').innerHTML = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17].map(h => '<option value="' + h + '">' + hh(h) + '</option>').join('');
  }

  function init() {
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light', false);
    $$('.tab').forEach(t => t.addEventListener('click', () => setView(t.dataset.view)));
    bindStudentView();
    bindForms();
    document.addEventListener('click', e => {
      const drop = e.target.closest('[data-drop]');
      if (drop) { dropCourse(drop.dataset.drop); return; }
      const pickBtn = e.target.closest('[data-pick]');
      if (pickBtn) { pickCourse(pickBtn.dataset.pick); $('#reg-q').focus(); return; }
      const unreq = e.target.closest('[data-unreq]');
      if (unreq) { changePrereq('remove', unreq.dataset.unreq); return; }
      const courseChip = e.target.closest('[data-course]');
      if (courseChip) { setView('catalog'); selectCourse(courseChip.dataset.course); return; }
      const stu = e.target.closest('[data-open-student]');
      if (stu) { setView('students'); selectStudent(stu.dataset.openStudent); return; }
      if (e.target.closest('#cap-save')) saveCapacity();
      if (e.target.closest('#req-add-btn')) changePrereq('add', $('#req-add').value);
    });
    $('#course-q').addEventListener('input', debounce(() => { S.code = null; loadCourses(); }, 150));
    $('#course-list').addEventListener('click', e => {
      const b = e.target.closest('[data-code]');
      if (b) selectCourse(b.dataset.code);
    });
    [['#dept-filter', 'dept'], ['#year-filter', 'year']].forEach(([sel, key]) => {
      $(sel).addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        S[key] = b.dataset[key];
        $$(sel + ' button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        S.code = null;
        loadCourses();
      });
    });
    bindGraph();
    $('#btn-undo').onclick = undo;
    $('#btn-bench').onclick = runBench;
    $('#btn-help').onclick = () => openDialog($('#help-modal'));
    $('#btn-theme').onclick = toggleTheme;
    $('#btn-reset').onclick = resetAll;
    $$('[data-close]').forEach(b => b.addEventListener('click', () => closeDialog(b.closest('.modal'))));
    $$('.modal').forEach(m => m.addEventListener('mousedown', e => { if (e.target === m) closeDialog(m); }));
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', () => { drawGraph(); drawBench(); });
    refreshAll();
    heartbeat();
  }

  init();
})();
