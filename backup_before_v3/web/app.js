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
    regPick: null,
    regOptions: [],
    regIndex: -1,
    online: null,
    failures: 0,
    view: 'students',
    bench: null,
    picked: new Set(),
    links: {},        // prerequisite lines per board: { edges, active }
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

  function hh(h) {
    return String(h).padStart(2, '0') + ':00';
  }

  function slot(c) {
    return c.days + ', ' + hh(c.start) + '-' + hh(c.start + c.len);
  }

  function shortSlot(c) {
    return c.days + ', ' + c.start + '-' + (c.start + c.len);
  }

  function dept(code) {
    return 'd-' + code.slice(0, 2);
  }

  function tag(code) {
    return '<span class="tag ' + dept(code) + '">' + esc(code) + '</span>';
  }

  function plural(n, word) {
    return n + ' ' + word + (n === 1 ? '' : 's');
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

  // Native dialogs: the browser traps focus, closes on Escape and restores focus.
  function openDialog(el, first) {
    el.showModal();
    if (first) first.focus();
  }

  function closeDialog(el) {
    el.close();
  }

  function confirmAction(title, text, yes) {
    const el = $('#confirm-modal');
    $('#confirm-title').textContent = title;
    $('#confirm-text').textContent = text;
    $('#confirm-yes').textContent = yes;
    return new Promise(resolve => {
      let answer = false;
      el.addEventListener('close', () => resolve(answer), { once: true });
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
    return '<span class="seats"><span class="seats-bar"><i style="width:' + Math.min(100, c.enrolled / c.capacity * 100).toFixed(0) +
      '%"></i></span><span>' + c.enrolled + '/' + c.capacity + '</span></span>';
  }

  // Prerequisite lines. A board holds a .board-inner with an <svg class="links">
  // and one [data-node] element per course; edges are [required, course] pairs.
  function chain(edges, code) {
    const walk = (from, to) => {
      const out = new Set(), queue = [code];
      while (queue.length) {
        const cur = queue.shift();
        edges.forEach(e => {
          if (e[from] === cur && !out.has(e[to])) { out.add(e[to]); queue.push(e[to]); }
        });
      }
      return out;
    };
    return { need: walk(1, 0), opens: walk(0, 1) };
  }

  function drawLinks(board) {
    const state = S.links[board.id], inner = $('.board-inner', board), svg = inner && $('.links', inner);
    if (!state || !svg || !inner.offsetWidth) return;
    const box = inner.getBoundingClientRect(), at = {};
    $$('[data-node]', inner).forEach(n => { at[n.dataset.node] = n; });
    const active = at[state.active] ? state.active : null;
    const hl = active ? chain(state.edges, active) : null;
    inner.classList.toggle('has-active', !!hl);
    Object.keys(at).forEach(code => {
      at[code].classList.toggle('self', code === active);
      at[code].classList.toggle('need', !!hl && hl.need.has(code));
      at[code].classList.toggle('opens', !!hl && hl.opens.has(code));
    });
    let html = '';
    state.edges.forEach(([a, b]) => {
      if (!at[a] || !at[b]) return;
      let cls = '';
      if (hl) {
        if ((b === active || hl.need.has(b)) && hl.need.has(a)) cls = 'need';
        else if ((a === active || hl.opens.has(a)) && hl.opens.has(b)) cls = 'opens';
        else cls = 'dim';
      }
      // lines out of already passed courses would drown the plan: show them on demand
      if ('quiet' in at[a].dataset && cls !== 'need') return;
      const p = at[a].getBoundingClientRect(), q = at[b].getBoundingClientRect();
      const x1 = p.right - box.left, y1 = p.top - box.top + p.height / 2, x2 = q.left - box.left, y2 = q.top - box.top + q.height / 2;
      if (x2 <= x1 && !cls) cls = 'bad';
      const bend = Math.max(24, Math.min(90, Math.abs(x2 - x1) / 2));
      html += '<path class="' + cls + '" d="M' + x1.toFixed(1) + ' ' + y1.toFixed(1) + 'C' + (x1 + bend).toFixed(1) + ' ' + y1.toFixed(1) + ' ' +
        (x2 - bend).toFixed(1) + ' ' + y2.toFixed(1) + ' ' + x2.toFixed(1) + ' ' + y2.toFixed(1) + '"/>' +
        '<circle class="' + cls + '" cx="' + (x2 - 1).toFixed(1) + '" cy="' + y2.toFixed(1) + '" r="3.5"/>';
    });
    svg.innerHTML = html;
  }

  function setLinks(board, edges) {
    S.links[board.id] = { edges, active: null };
    drawLinks(board);
  }

  // Pointing at or focusing a course follows its chain in both directions.
  function bindLinks(board, onActive) {
    const set = code => {
      const state = S.links[board.id];
      if (!state || state.active === code) return;
      state.active = code;
      drawLinks(board);
      if (onActive) onActive(code);
    };
    const over = e => {
      const n = e.target.closest('[data-node]');
      set(n ? n.dataset.node : null);
    };
    board.addEventListener('pointerover', over);
    board.addEventListener('focusin', over);
    board.addEventListener('pointerleave', () => set(null));
    board.addEventListener('focusout', () => set(null));
    new ResizeObserver(() => drawLinks(board)).observe(board);
  }

  function allEdges() {
    return S.all.flatMap(c => c.prereqs.map(r => [r, c.code]));
  }

  async function loadSummary() {
    let s;
    try { s = await api('GET', '/api/summary', undefined, 2500); } catch (e) { return; }
    render($('#summary'), '<b>' + s.seatsTaken + '</b> of ' + s.seats + ' seats taken, <b>' + s.waiting + '</b> waitlisted');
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
        '<span class="line"><span class="title">' + esc(s.name) + '</span>' + (s.waiting ? '<span class="waits">' + s.waiting + ' waiting</span>' : '') + '</span>' +
        '<span class="sub"><span>' + esc(s.id) + '</span><span>' + s.credits + ' credits now</span></span></button>').join('');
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
    const id = S.sid;
    if (!id) return;
    let p;
    try {
      p = await api('GET', '/api/students/' + encodeURIComponent(id));
    } catch (e) {
      if (e.status === 404 && S.sid === id) { S.sid = null; await loadStudents(); }
      return;
    }
    if (S.sid === id) showProfile(p);   // another student may have been picked meanwhile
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
    const g = p.progress, state = {};
    p.plan.terms.forEach((t, i) => t.courses.forEach(c => { state[c.code] = ['is-planned', 'planned for ' + termName(i + 1).toLowerCase()]; }));
    p.enrolled.forEach(c => { state[c.code] = ['is-now', 'this term']; });
    p.completed.forEach(c => { state[c] = ['is-passed', 'passed']; });
    const strip = levelGroups().map(l =>
      '<div class="strip-level" style="flex:' + l.courses.reduce((n, c) => n + c.credits, 0) + '"><span>' + l.level + '00 level</span><div class="cells">' +
      l.courses.map(c => {
        const st = state[c.code] || ['', 'not planned'];
        return '<i class="cell ' + st[0] + '" style="flex:' + c.credits + '" title="' + esc(c.code + ' ' + c.title) + ', ' + c.credits + ' credits, ' + st[1] + '"></i>';
      }).join('') + '</div></div>').join('');
    render($('#profile-head'),
      '<div class="who"><h1>' + esc(p.name) + '</h1><p>' + esc(p.id) + ', year ' + p.year + ', ' + p.credits + ' of ' + p.maxCredits + ' credits this term</p></div>' +
      '<div class="strip" role="img" aria-label="' + g.passed + ' of ' + g.total + ' credits passed, ' + g.current + ' this term, ' + g.planned + ' planned">' + strip + '</div>' +
      '<div class="strip-key"><span><i class="cell is-passed"></i>' + g.passed + ' credits passed</span><span><i class="cell is-now"></i>' + g.current + ' this term</span>' +
      '<span><i class="cell is-planned"></i>' + g.planned + ' planned</span><span><i class="cell"></i>' + g.unplanned + ' not planned</span><span>' +
      g.total + ' in the programme</span></div>');
  }

  // Semester planner.
  function termName(t) {
    return t === 1 ? 'Next term' : 'Term ' + t;
  }

  // A course slip. The transition name lets the browser fly it between tray and terms.
  function slip(c, extra, note, control, draggable) {
    return '<article class="slip ' + dept(c.code) + ' ' + extra + '" data-node="' + esc(c.code) + '" style="view-transition-name:slip-' + esc(c.code) + '"' +
      (draggable ? ' draggable="true" data-drag="' + esc(c.code) + '"' : '') + '><div class="slip-top">' + tag(c.code) + '<span>' + c.credits + ' credits</span></div>' +
      '<div class="slip-title">' + esc(c.title) + '</div><div class="slip-foot"><span>' + esc(note) + '</span>' + (control || '') + '</div></article>';
  }

  function moveSelect(code, label, from, to, skip, withRemove) {
    let opts = '<option value="">' + label + '</option>';
    for (let t = from; t <= to; t++) if (t !== skip) opts += '<option value="' + t + '">' + termName(t) + '</option>';
    if (withRemove) opts += '<option value="0">Take out of plan</option>';
    return '<select data-move="' + esc(code) + '" data-key="mv-' + esc(code) + '" aria-label="' + label + ' ' + esc(code) + '">' + opts + '</select>';
  }

  function column(term, title, credits, max, body, cls) {
    return '<section class="term ' + cls + '"' + (term > 0 ? ' data-term="' + term + '"' : '') + ' aria-label="' + title + '">' +
      '<header><div><h2>' + title + '</h2><span>' + credits + ' of ' + max + ' credits</span></div>' +
      '<span class="load-bar' + (credits > max ? ' over' : '') + '"><i style="width:' + Math.min(100, credits / max * 100).toFixed(0) +
      '%"></i></span></header><div class="slips">' + body + '</div></section>';
  }

  function renderPlan(p) {
    const plan = p.plan, max = plan.maxTerms, last = p.progress.lastTerm, board = $('#board');
    const bad = new Set(plan.issues.map(i => i.course));
    const shown = Math.min(max, Math.max(3, last + 1));

    let html = '<div class="board-inner"><svg class="links" aria-hidden="true"></svg>';
    if (p.completed.length) {
      html += '<section class="term done" aria-label="Passed"><header><div><h2>Passed</h2></div></header><div class="done-tags">' +
        p.completed.map(c => '<span class="tag ' + dept(c) + '" data-node="' + esc(c) + '" data-quiet>' + esc(c) + '</span>').join('') + '</div></section>';
    }
    html += column(0, 'This term', p.credits, p.maxCredits,
      p.enrolled.map(c => slip(c, '', shortSlot(c))).join('') +
      p.waiting.map(w => slip(w.course, 'locked', 'Waitlist position ' + w.position)).join('') ||
      '<p class="hint">Nothing registered yet.</p>', 'now');
    for (let t = 1; t <= shown; t++) {
      const term = plan.terms[t - 1] || { credits: 0, courses: [] };
      html += column(t, termName(t), term.credits, p.maxCredits,
        term.courses.map(c => slip(c, bad.has(c.code) ? 'bad' : '', shortSlot(c), moveSelect(c.code, 'Move', 1, max, t, true), true)).join('') ||
        '<p class="hint">Drop a course here.</p>', '');
    }
    render(board, html + '</div>');

    const pool = plan.unplanned.slice().sort((a, b) => a.soonest - b.soonest || a.course.code.localeCompare(b.course.code));
    const open = pool.filter(u => u.minTerm), blocked = pool.filter(u => !u.minTerm);
    render($('#pool'), pool.length ? '<header><h2>Not planned</h2><span class="hint">Drag a course into a term, or use its menu. It can only go after its prerequisites.</span></header><div class="tray-grid">' +
      open.map(u => slip(u.course, '', 'From ' + termName(u.minTerm).toLowerCase(), moveSelect(u.course.code, 'Add', u.minTerm, max, 0, false), true)).join('') + '</div>' +
      (blocked.length ? '<div class="blocked"><h3>Open up once their prerequisites are planned</h3><ul>' + blocked.map(u =>
        '<li title="' + esc(u.course.title) + '" style="view-transition-name:slip-' + esc(u.course.code) + '">' + tag(u.course.code) + ' after ' + esc(u.blockedBy.join(', ')) + '</li>').join('') + '</ul></div>' : '') : '');
    setLinks(board, allEdges());

    let summary;
    const left = plan.unplanned.length + (plan.unplanned.length === 1 ? ' course' : ' courses');
    if (!plan.unplanned.length && !last) summary = 'Nothing left to plan.';
    else if (!last) summary = 'No plan yet. ' + left + ' to schedule.';
    else summary = 'Plan runs ' + last + ' term' + (last > 1 ? 's' : '') + ' ahead' +
      (plan.unplanned.length ? ', ' + left + ' still unplanned.' : ', covering every remaining course.');
    $('#plan-summary').textContent = summary;
    $('#btn-clear-plan').disabled = !last;
    render($('#plan-issues'), plan.issues.length ? '<div class="issues"><b>This plan needs attention</b><ul>' +
      plan.issues.map(i => '<li>' + esc(capitalize(i.text)) + '</li>').join('') + '</ul></div>' : '');
  }

  async function planAction(body, done) {
    const id = S.sid;
    if (!id) return;
    try {
      const p = await api('POST', '/api/students/' + encodeURIComponent(id) + '/plan', body);
      if (S.sid === id) {
        if (document.startViewTransition) document.startViewTransition(() => showProfile(p));
        else showProfile(p);
      }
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

  // First term a course could go in, from what is passed, taken now or planned.
  function earliestTerm(code) {
    const c = S.all.find(x => x.code === code);
    let first = 1;
    (c ? c.prereqs : []).forEach(r => {
      const t = S.profile.plan.terms.findIndex(x => x.courses.some(k => k.code === r));
      if (t >= 0) first = Math.max(first, t + 2);
    });
    return first;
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
      const first = earliestTerm(dragging);
      $$('.term[data-term]', area).forEach(t => t.classList.toggle('too-early', Number(t.dataset.term) < first));
    });
    area.addEventListener('dragend', e => {
      dragging = null;
      unmark();
      $$('.too-early', area).forEach(x => x.classList.remove('too-early'));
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
    const taken = p.enrolled.concat(p.waiting.map(w => w.course)).some(c => c.code === S.regPick);
    const ghost = taken ? null : S.all.find(c => c.code === S.regPick);
    const drawn = ghost ? p.enrolled.concat(ghost) : p.enrolled;
    const end = Math.max(LAST_HOUR, ...drawn.map(c => c.start + c.len));
    const start = Math.min(FIRST_HOUR, ...drawn.map(c => c.start));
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
          '" title="' + esc(c.code + ' ' + c.title + ', ' + slot(c)) + '. Click to drop."><b>' + esc(c.code) + '</b><span>' + esc(c.title) + '</span></button>';
      }
    });
    for (let d = 0; ghost && d < 5; d++) {
      if (!(ghost.daysMask & (1 << d))) continue;
      const clash = p.enrolled.some(c => (c.daysMask & (1 << d)) && c.start < ghost.start + ghost.len && ghost.start < c.start + c.len);
      html += '<div class="tt-class tt-ghost ' + dept(ghost.code) + (clash ? ' clash' : '') + '" style="grid-column:' + (d + 2) + ';grid-row:' +
        (ghost.start - start + 2) + ' / span ' + ghost.len + '"><b>' + esc(ghost.code) + '</b><span>' + (clash ? 'Clash' : 'Preview') + '</span></div>';
    }
    render($('#timetable'), html);
  }

  function renderEnrolled(p) {
    $('#term-summary').textContent = p.enrolled.length + ' enrolled, ' + p.waiting.length + ' waitlisted';
    if (!p.enrolled.length && !p.waiting.length) {
      render($('#enrolled-list'), '<p class="empty">Nothing yet. Register above.</p>');
      return;
    }
    const row = (c, badge, label) => '<tr><td>' + tag(c.code) + '</td><td>' + esc(c.title) +
      '</td><td>' + badge + '</td><td>' + esc(slot(c)) + '</td><td class="right">' + c.credits + '</td><td class="right"><button class="btn btn-sm btn-quiet" data-drop="' +
      esc(c.code) + '" data-key="d-' + esc(c.code) + '">' + label + '</button></td></tr>';
    render($('#enrolled-list'), '<div class="table-scroll"><table><thead><tr><th>Code</th><th>Title</th><th>Status</th><th>Slot</th><th class="right">Credits</th><td></td></tr></thead><tbody>' +
      p.enrolled.map(c => row(c, '<span class="st-ok">Enrolled</span>', 'Drop')).join('') +
      p.waiting.map(w => row(w.course, '<span class="st-wait">Waitlist, position ' + w.position + '</span>', 'Leave')).join('') +
      '</tbody></table></div>');
  }

  function renderEligible(p) {
    $('#eligible-count').textContent = p.eligible.length;
    render($('#eligible'), p.eligible.length ? p.eligible.map(c =>
      '<button class="tag-btn" data-pick="' + esc(c) + '" data-key="e-' + esc(c) + '">' + tag(c) + '</button>').join('')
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
    if (S.profile) renderTimetable(S.profile);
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
      '<li role="option" id="opt-' + i + '" data-i="' + i + '" aria-selected="' + (i === S.regIndex) + '">' + tag(c.code) +
      '<span>' + esc(c.title) + '</span><span class="hint">' + c.enrolled + '/' + c.capacity + ' seats</span></li>').join('')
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
    renderTimetable(S.profile);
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
      '<div class="panel"><h2>' + g.level + '00 level</h2>' + g.courses.map(c => {
        const missing = c.prereqs.filter(x => !done.has(x));
        let why = '', off = false;
        if (taking.has(c.code)) { why = 'Being taken this term'; off = true; }
        else if (waiting.has(c.code)) { why = 'On the waitlist'; off = true; }
        else if (!done.has(c.code) && missing.length) { why = 'Needs ' + missing.join(', '); off = true; }
        return '<label class="check-row' + (off ? ' off' : '') + '"><input type="checkbox" data-passed="' + esc(c.code) + '" data-key="r-' + esc(c.code) + '"' +
          (done.has(c.code) ? ' checked' : '') + (off ? ' disabled' : '') + '><span>' + tag(c.code) + esc(c.title) +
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
    $$('[data-stab]').forEach(b => {
      b.setAttribute('aria-selected', String(b.dataset.stab === name));
      b.tabIndex = b.dataset.stab === name ? 0 : -1;
    });
    ['plan', 'register', 'record', 'activity'].forEach(n => { $('#stab-' + n).hidden = n !== name; });
    if (name === 'plan') drawLinks($('#board'));
  }

  // Add student.
  function renderStudentPicker() {
    $('#sf-courses').innerHTML = levelGroups().map(g => '<h3>' + g.level + '00 level</h3>' + g.courses.map(c =>
      '<label class="check-row"><input type="checkbox" value="' + esc(c.code) + '"' + (S.picked.has(c.code) ? ' checked' : '') + '><span>' +
      tag(c.code) + esc(c.title) + '</span></label>').join('')).join('');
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
      toast('Added ' + p.name + ' as ' + p.id + '.');
      openDetail(true);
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
      '<label class="check-row"><input type="checkbox" value="' + esc(c.code) + '"><span>' + tag(c.code) + esc(c.title) + '</span></label>').join('');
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
      '<span class="line">' + tag(c.code) + '<span class="title">' + esc(c.title) + '</span></span>' +
      '<span class="sub"><span>' + esc(slot(c)) + '</span>' + (c.waiting ? '<span class="waits">' + c.waiting + ' waiting</span>' : '') + seatsHtml(c) + '</span></button>').join('')
      : '<p class="empty">No course matches. Try fewer words or another filter.</p>');
    if (!S.code && S.courses.length) selectCourse(S.courses[0].code);
  }

  async function selectCourse(code) {
    S.code = code;
    $$('#course-list .row').forEach(r => r.setAttribute('aria-current', String(r.dataset.code === code)));
    await loadCourse();
  }

  function nodeHtml(c, full) {
    return '<button class="node ' + dept(c.code) + (c.enrolled >= c.capacity ? ' full' : '') + '" data-node="' + esc(c.code) + '" data-course="' + esc(c.code) +
      '" data-key="n-' + esc(c.code) + '"><span class="node-top">' + tag(c.code) + (full ? seatsHtml(c) : '') + '</span><b>' + esc(c.title) + '</b></button>';
  }

  async function loadCourse() {
    const code = S.code;
    if (!code) return;
    let d;
    try { d = await api('GET', '/api/courses/' + encodeURIComponent(code)); } catch (e) { return; }
    if (S.code !== code) return;
    const c = d.course, known = {};
    S.all.forEach(x => { known[x.code] = x; });
    const look = x => known[x] || { code: x, title: '', enrolled: 0, capacity: 1 };
    const options = S.all.filter(x => x.code !== c.code && !c.prereqs.includes(x.code))
      .map(x => '<option value="' + esc(x.code) + '">' + esc(x.code + ' ' + x.title) + '</option>').join('');
    const people = (list, wait) => list.length ? '<div class="table-scroll"><table><thead><tr>' + (wait ? '<th>Place</th>' : '') +
      '<th>Student</th><th>ID</th><th class="right">Year</th></tr></thead><tbody>' + list.map(p =>
      '<tr>' + (wait ? '<td>' + p.position + '</td>' : '') + '<td><button class="link" data-open-student="' + esc(p.id) + '">' +
      esc(p.name) + '</button></td><td>' + esc(p.id) + '</td><td class="right">' + p.year + '</td></tr>').join('') + '</tbody></table></div>'
      : '<p class="hint">' + (wait ? 'Nobody is waiting.' : 'No one has enrolled yet.') + '</p>';
    render($('#course-detail'),
      '<div class="detail-head"><div>' + tag(c.code) + '<h1>' + esc(c.title) + '</h1></div>' +
      '<div class="cap-edit"><label class="field-inline" for="cap-input">Seats <input id="cap-input" type="number" min="' + Math.max(1, c.enrolled) +
      '" max="300" value="' + c.capacity + '"></label><button class="btn" id="cap-save" data-needs-server>Save seats</button></div></div>' +
      '<dl class="facts"><div><dt>Meets</dt><dd>' + esc(slot(c)) + '</dd></div><div><dt>Credits</dt><dd>' + c.credits + '</dd></div><div><dt>Level</dt><dd>' + c.level +
      '</dd></div><div><dt>Seats taken</dt><dd>' + c.enrolled + ' of ' + c.capacity + '</dd></div><div><dt>Waitlisted</dt><dd>' + c.waiting + '</dd></div></dl>' +
      '<div class="on-board chain" id="chain"><div class="board-inner"><svg class="links" aria-hidden="true"></svg>' +
      '<section class="chain-col"><h2>Requires</h2><div>' + (c.prereqs.map(x => '<div class="chain-item">' + nodeHtml(look(x)) +
        '<button class="x" data-unreq="' + esc(x) + '" data-needs-server aria-label="Remove ' + esc(x) + ' as a prerequisite" title="Remove prerequisite">&times;</button></div>').join('') ||
        '<p class="hint">Nothing. Open to everyone.</p>') + '</div></section>' +
      '<section class="chain-col"><h2>This course</h2><div>' + nodeHtml(c) + '</div></section>' +
      '<section class="chain-col"><h2>Opens</h2><div>' + (d.unlocks.map(x => nodeHtml(look(x))).join('') || '<p class="hint">No course lists this one.</p>') + '</div></section></div></div>' +
      '<div class="req-edit"><div class="cap-edit"><select id="req-add" aria-label="Course to require">' + options +
      '</select><button class="btn" id="req-add-btn" data-needs-server>Add prerequisite</button></div>' +
      '<p class="hint">All needed first: ' + (d.allPrereqs.length ? esc(d.allPrereqs.join(', ')) : 'none') + '</p></div>' +
      '<div class="two"><section class="panel"><div class="panel-title"><h2>Enrolled</h2><span class="hint">' + plural(d.roster.length, 'student') + '</span></div>' +
      people(d.roster, false) + '</section><section class="panel"><div class="panel-title"><h2>Waitlist</h2><span class="hint">Higher year first, then earlier request</span></div>' +
      people(d.waitlist, true) + '</section></div>');
    setLinks($('#chain'), c.prereqs.map(x => [x, c.code]).concat(d.unlocks.map(x => [c.code, x])));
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

  // Curriculum: one column per topological level. Each column is ordered by the
  // average position of its neighbours (barycentre sweeps), which untangles the lines.
  async function loadGraph() {
    try { S.graph = await api('GET', '/api/graph'); } catch (e) { return; }
    $('#btn-undo').disabled = !S.graph.canUndo;
    renderGraph();
  }

  function graphEdges() {
    return S.graph.edges.map(([a, b]) => [S.graph.courses[a].code, S.graph.courses[b].code]);
  }

  function renderGraph() {
    const g = S.graph, edges = graphEdges(), pos = {};
    const levels = [];
    g.courses.forEach(c => { (levels[c.level - 1] = levels[c.level - 1] || []).push(c); });
    const place = col => col.forEach((c, i) => { pos[c.code] = (i + 0.5) / col.length; });
    levels.forEach(col => { col.sort((a, b) => a.code.localeCompare(b.code)); place(col); });
    const sweep = (col, near, self) => {
      const want = {};
      col.forEach(c => {
        const at = edges.filter(e => e[self] === c.code).map(e => pos[e[near]]);
        want[c.code] = at.length ? at.reduce((x, y) => x + y, 0) / at.length : pos[c.code];
      });
      col.sort((a, b) => want[a.code] - want[b.code]);
      place(col);
    };
    for (let k = 0; k < 6; k++) {
      levels.forEach(col => sweep(col, 0, 1));
      levels.slice().reverse().forEach(col => sweep(col, 1, 0));
    }
    render($('#graph'), '<div class="board-inner"><svg class="links" aria-hidden="true"></svg>' + levels.map((col, i) =>
      '<section class="level"><h2>Level ' + (i + 1) + '</h2><div>' + col.map(c => nodeHtml(c, true)).join('') + '</div></section>').join('') + '</div>');
    setLinks($('#graph'), edges);
  }

  function graphNote(code) {
    const c = code && S.graph.courses.find(x => x.code === code);
    if (!c) { $('#graph-tip').textContent = 'Point at a course to follow its chain.'; return; }
    const rel = chain(graphEdges(), code);
    $('#graph-tip').textContent = c.code + ' needs ' + plural(rel.need.size, 'course') + ' first and opens ' + rel.opens.size + '.';
  }

  // Benchmark view: log-log line chart in SVG, with a crosshair that reads every series.
  function lineChart(el, series, xs, unit) {
    const W = el.clientWidth, H = 270, pad = { l: 52, r: 92, t: 10, b: 40 };
    if (!W) return;
    const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
    const ys = series.flatMap(s => s.pts).filter(v => v > 0);
    const lo = Math.floor(Math.log10(Math.min(...ys))), hi = Math.max(lo + 1, Math.ceil(Math.log10(Math.max(...ys))));
    const x0 = Math.log10(xs[0]), x1 = Math.log10(xs[xs.length - 1]);
    const X = v => pad.l + (Math.log10(v) - x0) / (x1 - x0 || 1) * pw;
    const Y = v => pad.t + ph - (Math.log10(Math.max(v, Math.pow(10, lo))) - lo) / (hi - lo) * ph;
    let g = '';
    for (let e = lo; e <= hi; e++) {
      const y = Y(Math.pow(10, e));
      g += '<line class="grid" x1="' + pad.l + '" x2="' + (pad.l + pw) + '" y1="' + y + '" y2="' + y + '"/><text x="' + (pad.l - 8) + '" y="' + (y + 4) +
        '" text-anchor="end">' + (e >= 0 ? fmt(Math.pow(10, e)) : Math.pow(10, e).toFixed(-e)) + '</text>';
    }
    xs.forEach(v => { g += '<text x="' + X(v) + '" y="' + (pad.t + ph + 18) + '" text-anchor="middle">' + (v >= 1000 ? v / 1000 + 'k' : v) + '</text>'; });
    g += '<text x="' + (pad.l + pw / 2) + '" y="' + (H - 4) + '" text-anchor="middle">n (keys or titles)</text><line class="cross" y1="' + pad.t + '" y2="' + (pad.t + ph) + '" visibility="hidden"/>';
    series.forEach(s => {
      g += '<polyline fill="none" stroke="' + s.color + '" stroke-width="2" stroke-linejoin="round" points="' + s.pts.map((v, i) => X(xs[i]) + ',' + Y(v)).join(' ') + '"/>' +
        s.pts.map((v, i) => '<circle cx="' + X(xs[i]) + '" cy="' + Y(v) + '" r="4" fill="' + s.color + '" stroke="var(--surface)" stroke-width="2"/>').join('');
    });
    // end labels, pushed apart so that close lines stay readable
    const ends = series.map(s => ({ s, y: Y(s.pts[s.pts.length - 1]) + 4 })).sort((a, b) => a.y - b.y);
    ends.forEach((e, i) => { if (i) e.y = Math.max(e.y, ends[i - 1].y + 15); });
    const over = Math.max(0, ends[ends.length - 1].y - (pad.t + ph + 4));
    ends.forEach(e => { g += '<text class="end" x="' + (pad.l + pw + 10) + '" y="' + (e.y - over) + '">' + e.s.name + '</text>'; });
    el.innerHTML = '<div class="legend">' + series.map(s => '<span><i class="swatch" style="background:' + s.color + '"></i>' + s.name + '</span>').join('') +
      '</div><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + series.map(s => s.name).join(', ') + ' in ' + unit + ' against n. The table below has every value.">' + g + '</svg><div class="tip" hidden></div>';
    const svg = $('svg', el), tip = $('.tip', el), cross = $('.cross', el);
    svg.onpointermove = e => {
      const mx = e.clientX - svg.getBoundingClientRect().left;
      let k = 0;
      xs.forEach((v, i) => { if (Math.abs(X(v) - mx) < Math.abs(X(xs[k]) - mx)) k = i; });
      const px = X(xs[k]);
      cross.setAttribute('x1', px);
      cross.setAttribute('x2', px);
      cross.setAttribute('visibility', 'visible');
      tip.innerHTML = '<b>n = ' + fmt(xs[k]) + '</b>' + series.map(s => '<div><span><i class="swatch" style="background:' + s.color + '"></i>' + s.name + '</span><b>' +
        (Number.isInteger(s.pts[k]) ? fmt(s.pts[k]) : s.pts[k].toFixed(s.pts[k] < 1 ? 3 : 1)) + ' ' + unit + '</b></div>').join('');
      tip.hidden = false;
      tip.style.left = (px > W / 2 ? px - tip.offsetWidth - 14 : px + 14) + 'px';
      tip.style.top = '40px';
    };
    svg.onpointerleave = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };
  }

  function drawBench() {
    const b = S.bench;
    if (!b || S.view !== 'bench') return;
    const xs = b.rows.map(r => r.n), pts = key => b.rows.map(r => r[key]);
    lineChart($('#chart-height'), [
      { name: 'AVL tree', color: 'var(--c-CS)', pts: pts('avlHeight') },
      { name: 'Plain BST', color: 'var(--c-PH)', pts: pts('bstHeight') }
    ], xs, 'levels');
    lineChart($('#chart-time'), [
      { name: 'AVL tree', color: 'var(--c-CS)', pts: pts('avlMs') },
      { name: 'Plain BST', color: 'var(--c-PH)', pts: pts('bstMs') },
      { name: 'Trie search', color: 'var(--c-EN)', pts: pts('trieMs') },
      { name: 'Scan titles', color: 'var(--c-MA)', pts: pts('scanMs') }
    ], xs, 'ms');
  }

  function renderBench() {
    const b = S.bench, last = b.rows[b.rows.length - 1];
    $('#bench-empty').hidden = true;
    $('#bench-results').hidden = false;
    const finding = (label, big, note) => '<div><dt>' + label + '</dt><dd class="big">' + big + '</dd><dd>' + note + '</dd></div>';
    $('#bench-findings').innerHTML =
      finding('AVL tree against plain tree', fmt(Math.round(last.bstMs / Math.max(last.avlMs, 0.001))) + '× faster', last.avlMs.toFixed(1) + ' ms against ' + fmt(Math.round(last.bstMs)) + ' ms') +
      finding('Tree height at ' + fmt(last.n) + ' keys', last.avlHeight + ' against ' + fmt(last.bstHeight), 'The plain tree turns into a list') +
      finding('Trie against scanning titles', fmt(Math.round(last.scanMs / Math.max(last.trieMs, 0.001))) + '× faster',
        b.rows.every(r => r.agree) ? 'Identical matches in every run' : 'Results differed; see the table');
    $('#bench-table').innerHTML = '<table><thead><tr><th>n</th><th class="right">AVL height</th><th class="right">BST height</th><th class="right">AVL ms</th>' +
      '<th class="right">BST ms</th><th class="right">Trie ms</th><th class="right">Scan ms</th><th class="right">Matches</th></tr></thead><tbody>' +
      b.rows.map(r => '<tr><td>' + fmt(r.n) + '</td>' + [r.avlHeight, fmt(r.bstHeight), r.avlMs.toFixed(2), r.bstMs.toFixed(1), r.trieMs.toFixed(3), r.scanMs.toFixed(1),
        fmt(r.hits) + (r.agree ? '' : ' (differs)')].map(v => '<td class="right">' + v + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
    drawBench();
  }

  async function runBench() {
    const btn = $('#btn-bench'), note = $('#bench-empty');
    btn.disabled = true;
    btn.textContent = 'Running';
    if (!S.bench) note.textContent = 'Running. The plain tree at 16,000 keys takes about a second.';
    try {
      S.bench = await api('GET', '/api/benchmark?max=' + $('#bench-max').value, undefined, 60000);
      renderBench();
    } catch (e) {
      if (!S.bench) note.textContent = 'The benchmark did not finish: ' + e.message + '. Run it again.';
      failed(e);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Run benchmark';
    }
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
    $$('[data-view]').forEach(t => {
      if (t.dataset.view === view) t.setAttribute('aria-current', 'page');
      else t.removeAttribute('aria-current');
    });
    ['students', 'catalog', 'graph', 'bench'].forEach(v => { $('#view-' + v).hidden = v !== view; });
    if (view === 'catalog') { loadCourses(); loadCourse(); }
    if (view === 'graph') loadGraph();
    if (view === 'bench') drawBench();
  }

  // On narrow screens the list and the detail take turns.
  function openDetail(open) {
    const v = $('#view-' + S.view);
    v.classList.toggle('detail-open', open);
    if (open) v.scrollTop = 0;
    if (open && S.view === 'students') drawLinks($('#board'));
  }

  function setTheme(theme, persist) {
    document.documentElement.dataset.theme = theme;
    if (persist) {
      try { localStorage.setItem('courseflow-theme', theme); } catch (e) { /* storage blocked */ }
    }
    $('#theme-icon').setAttribute('href', theme === 'dark' ? '#i-sun' : '#i-moon');
    $('#btn-theme').setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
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
    if (e.key === 'Escape') {
      if ($('dialog[open]')) return;   // the browser closes it
      if (!$('#reg-options').hidden) closeOptions();
      else if (e.target.matches('input, select')) e.target.blur();
      return;
    }
    if ($('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey || e.target.matches('input, select, textarea')) return;
    const k = e.key.toLowerCase();
    if (k >= '1' && k <= '4') setView(['students', 'catalog', 'graph', 'bench'][Number(k) - 1]);
    else if (k === 'n') { if (S.view === 'catalog') openCourseForm(); else openStudentForm(); }
    else if (k === '/') {
      const target = { students: '#student-q', catalog: '#course-q' }[S.view];
      if (target) $(target).focus();
    }
    else if (k === 'p') { setView('students'); setStab('plan'); openDetail(true); }
    else if (k === 'r') { setView('students'); setStab('register'); openDetail(true); $('#reg-q').focus(); }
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
      if (b) { selectStudent(b.dataset.sid); openDetail(true); }
    });
    const tabs = $$('[data-stab]');
    tabs.forEach((b, i) => {
      b.addEventListener('click', () => setStab(b.dataset.stab));
      b.addEventListener('keydown', e => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        const next = tabs[(i + step + tabs.length) % tabs.length];
        setStab(next.dataset.stab);
        next.focus();
      });
    });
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
    $$('[data-view]').forEach(t => t.addEventListener('click', () => setView(t.dataset.view)));
    $$('[data-back]').forEach(b => b.addEventListener('click', () => openDetail(false)));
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
      if (courseChip) { setView('catalog'); selectCourse(courseChip.dataset.course); openDetail(true); return; }
      const stu = e.target.closest('[data-open-student]');
      if (stu) { setView('students'); selectStudent(stu.dataset.openStudent); openDetail(true); return; }
      if (e.target.closest('#cap-save')) saveCapacity();
      if (e.target.closest('#req-add-btn')) changePrereq('add', $('#req-add').value);
    });
    $('#course-q').addEventListener('input', debounce(() => { S.code = null; loadCourses(); }, 150));
    $('#course-list').addEventListener('click', e => {
      const b = e.target.closest('[data-code]');
      if (b) { selectCourse(b.dataset.code); openDetail(true); }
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
    bindLinks($('#board'));
    bindLinks($('#graph'), graphNote);
    $('#btn-undo').onclick = undo;
    $('#btn-bench').onclick = runBench;
    $('#btn-help').onclick = () => openDialog($('#help-modal'));
    $('#btn-theme').onclick = toggleTheme;
    $('#btn-reset').onclick = resetAll;
    $$('[data-close]').forEach(b => b.addEventListener('click', () => closeDialog(b.closest('dialog'))));
    if (!('closedBy' in HTMLDialogElement.prototype)) {   // Safari: close on a backdrop click ourselves
      $$('dialog').forEach(d => d.addEventListener('click', e => {
        const r = d.getBoundingClientRect();
        const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
        if (e.target === d && !inside) d.close();
      }));
    }
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', () => {
      drawBench();
      if ($('#chain')) drawLinks($('#chain'));
    });
    document.fonts.ready.then(() => ['board', 'graph'].forEach(id => drawLinks($('#' + id))));
    refreshAll();
    heartbeat();
  }

  init();
})();
