(function () {
  'use strict';

  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const FIRST_HOUR = 8, LAST_HOUR = 18;
  const VIEWS = ['overview', 'students', 'catalog', 'graph', 'bench'];
  const SEAT_LIMIT = 24;   // above this the seat chart draws a bar, not seats
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const S = {
    keysOn: (() => { try { return localStorage.getItem('courseflow-keys') !== 'off'; } catch (e) { return true; } })(),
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
    view: 'overview',
    bench: null,
    picked: new Set(),
    links: {},        // prerequisite lines per board: { edges, active }
    renderKeys: {},
    summaryKey: null,
    benching: false   // the server is single-threaded: it is silent while it measures
  };

  // Only the newest request for a part of the screen may update it.
  const newest = {};
  function ticket(part) {
    const mine = (newest[part] || 0) + 1;
    newest[part] = mine;
    return () => newest[part] === mine;
  }

  // An action that is still running cannot be started a second time.
  const running = new Set();
  async function once(name, work) {
    if (running.has(name)) return;
    running.add(name);
    try { await work(); } finally { running.delete(name); }
  }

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

  function initials(name) {
    return name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => Array.from(w)[0]).join('').toUpperCase();
  }

  function monogram(name) {
    return '<span class="monogram" aria-hidden="true">' + esc(initials(name)) + '</span>';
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
      if (!S.benching && ++S.failures >= 2) setOnline(false);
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
    $$('[data-needs-server]').forEach(el => {
      if (!ok) {
        if (el.tagName === 'A') { el.setAttribute('aria-disabled', 'true'); el.tabIndex = -1; }
        else if (!el.disabled) { el.disabled = true; el.dataset.offline = '1'; }
      } else if (el.tagName === 'A') { el.removeAttribute('aria-disabled'); el.removeAttribute('tabindex'); }
      else if (el.dataset.offline) { el.disabled = false; delete el.dataset.offline; }
    });
    if (ok && wasDown) {
      toast('Connection restored.');
      refreshAll();
    }
  }

  function toast(message, kind) {
    const el = document.createElement('div');
    el.className = 'toast' + (kind ? ' toast-' + kind : '');
    el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    const text = document.createElement('span');
    text.textContent = message;
    el.appendChild(text);
    const life = kind === 'error' ? 8000 : 4000;
    el.style.setProperty('--life', life + 'ms');
    const close = () => { clearTimeout(timer); el.classList.add('out'); setTimeout(() => el.remove(), 250); };
    const x = document.createElement('button');
    x.className = 'toast-x';
    x.type = 'button';
    x.setAttribute('aria-label', 'Dismiss');
    x.textContent = '\u00d7';
    x.onclick = close;
    el.appendChild(x);
    let timer = setTimeout(close, life);
    const hold = () => { clearTimeout(timer); el.classList.add('held'); };
    const resume = () => { el.classList.remove('held'); timer = setTimeout(close, 2000); };
    el.addEventListener('pointerenter', hold);
    el.addEventListener('pointerleave', resume);
    el.addEventListener('focusin', hold);
    el.addEventListener('focusout', resume);
    const box = $('#toasts');
    box.appendChild(el);
    while (box.children.length > 3) box.firstChild.remove();
  }

  // A load that failed says so and offers a retry instead of a skeleton forever.
  function renderError(el, what, retry) {
    if (!el) return;
    delete S.renderKeys[el.id];
    el.innerHTML = '<div class="load-error" role="alert"><p>Couldn\u2019t load ' + esc(what) + '.</p><button type="button" class="btn btn-sm">Try again</button></div>';
    el.setAttribute('aria-busy', 'false');
    el.querySelector('button').onclick = () => { el.innerHTML = '<div class="skeleton"></div>'; retry(); };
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
    const at = {};
    // offsets, not getBoundingClientRect: they ignore entrance animations in flight
    const place = el => {
      let left = 0, top = 0;
      for (let e = el; e && e !== inner; e = e.offsetParent) {
        left += e.offsetLeft + (e === el ? 0 : e.clientLeft);
        top += e.offsetTop + (e === el ? 0 : e.clientTop);
      }
      return { left, top, width: el.offsetWidth, height: el.offsetHeight };
    };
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
      const p = place(at[a]), q = place(at[b]);
      const x1 = p.left + p.width, y1 = p.top + p.height / 2, x2 = q.left, y2 = q.top + q.height / 2;
      if (x2 <= x1 && !cls) cls = 'bad';
      const bend = Math.max(24, Math.min(90, Math.abs(x2 - x1) / 2));
      html += '<path class="' + cls + '" d="M' + x1.toFixed(1) + ' ' + y1.toFixed(1) + 'C' + (x1 + bend).toFixed(1) + ' ' + y1.toFixed(1) + ' ' +
        (x2 - bend).toFixed(1) + ' ' + y2.toFixed(1) + ' ' + x2.toFixed(1) + ' ' + y2.toFixed(1) + '"/>' +
        '<circle class="' + cls + '" cx="' + (x2 - 1).toFixed(1) + '" cy="' + y2.toFixed(1) + '" r="3.5"/>';
    });
    // unchanged geometry keeps the same elements, so a running animation survives
    if (svg.drawn !== html) {
      svg.drawn = html;
      svg.innerHTML = html;
    }
  }

  function chalk(board, delay) {
    Motion.draw($$('.links path', board), { delay });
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
    let summary;
    try { summary = await api('GET', '/api/summary', undefined, 2500); } catch (e) { return; }
    const key = JSON.stringify(summary);
    const changed = S.summaryKey !== null && S.summaryKey !== key;   // e.g. edited in another tab
    S.summaryKey = key;
    if (changed) refreshAll();   // edited in another tab: bring every view up to date
  }

  async function loadAllCourses() {
    try { S.all = await api('GET', '/api/courses'); } catch (e) { return; }
    renderDeptFilter();
  }

  // One button for every department that has a course.
  function renderDeptFilter() {
    const usual = ['CS', 'MA', 'PH', 'EN'];
    const rank = d => (usual.indexOf(d) + 1) || usual.length + 1;
    const depts = Array.from(new Set(S.all.map(c => c.code.slice(0, 2)))).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    if (S.dept && !depts.includes(S.dept)) S.dept = '';
    const box = $('#dept-filter'), want = [''].concat(depts);
    if (want.join() === $$('button', box).map(b => b.dataset.dept).join()) return;
    $$('button', box).forEach(b => b.remove());
    want.forEach(d => {
      const b = document.createElement('button');
      b.dataset.dept = d;
      b.textContent = d || 'All';
      b.setAttribute('aria-pressed', String(d === S.dept));
      box.appendChild(b);
    });
  }

  // Overview: the whole department as a chart of its seats.
  async function loadOverview() {
    const current = ticket('overview');
    let courses, summary, log, waiting;
    try {
      [courses, summary, log] = await Promise.all([api('GET', '/api/courses'), api('GET', '/api/summary'), api('GET', '/api/log')]);
      const got = await Promise.allSettled(courses.filter(c => c.waiting).map(c => api('GET', '/api/courses/' + encodeURIComponent(c.code))));
      waiting = got.filter(r => r.status === 'fulfilled').map(r => r.value);
    } catch (e) {
      if (current() && !S.renderKeys.seatmap) { renderError($('#seatmap'), 'the seat chart', loadOverview); renderError($('#ov-waiting'), 'the waitlists', loadOverview); renderError($('#ov-log'), 'recent activity', loadOverview); }
      return;
    }
    if (!current()) return;

    const full = courses.filter(c => c.enrolled >= c.capacity).length;
    render($('#ov-lead'), '<b>' + summary.seatsTaken + '</b> of ' + summary.seats + ' seats are taken across ' + plural(courses.length, 'course') + '. ' +
      (summary.waiting ? '<b>' + summary.waiting + '</b> ' + (summary.waiting === 1 ? 'request is' : 'requests are') + ' waiting for a seat' : 'Nobody is waiting for a seat') +
      (full ? ', and <b>' + full + '</b> ' + (full === 1 ? 'course is' : 'courses are') + ' full.' : '.'));

    render($('#seatmap'), levelGroups(courses).map(g =>
      '<div class="seat-level"><h3>' + g.level + '00 level</h3>' + g.courses.map(seatRow).join('') + '</div>').join(''));

    render($('#ov-waiting'), waiting.length ? waiting.map(d =>
      '<div class="wait-item"><div class="line">' + tag(d.course.code) + '<button class="link" data-course="' + esc(d.course.code) + '">' + esc(d.course.title) + '</button></div><p>' +
      d.waitlist.slice(0, 3).map(p => p.position + '. ' + esc(p.name)).join(', ') + (d.waitlist.length > 3 ? ' and ' + (d.waitlist.length - 3) + ' more' : '') + '</p></div>').join('')
      : '<p class="hint">Every request has a seat.</p>');

    render($('#ov-log'), log.length ? '<ul class="feed">' + log.slice(0, 7).map(e =>
      '<li class="k-' + esc(e.kind) + '"><i></i><span>' + esc(e.text) + '</span></li>').join('') + '</ul>'
      : '<p class="hint">Nothing has changed since the catalog was loaded.</p>');
  }

  function seatRow(c) {
    const seats = (n, kind) => ('<i class="seat ' + kind + '"></i>').repeat(Math.max(0, n));
    let line;
    if (c.capacity <= SEAT_LIMIT) {
      line = seats(c.enrolled, 'taken') + seats(c.capacity - c.enrolled, '') +
        (c.waiting ? '<i class="gap"></i>' + seats(Math.min(c.waiting, 6), 'wait') + (c.waiting > 6 ? '<em>+' + (c.waiting - 6) + '</em>' : '') : '');
    } else {
      line = '<span class="meter"><i style="width:' + Math.min(100, c.enrolled / c.capacity * 100).toFixed(1) + '%"></i></span>' +
        (c.waiting ? '<em>+' + c.waiting + ' waiting</em>' : '');
    }
    return '<button class="seat-row' + (c.enrolled >= c.capacity ? ' full' : '') + '" data-course="' + esc(c.code) + '" data-key="ov-' + esc(c.code) +
      '">' + tag(c.code) + '<span class="name">' + esc(c.title) + '</span><span class="seats-line">' + line +
      '</span><span class="num">' + c.enrolled + '/' + c.capacity + '</span><span class="sr"> seats taken' + (c.waiting ? ', ' + c.waiting + ' waiting' : '') + '</span></button>';
  }

  function enterOverview() {
    Motion.rise($$('#view-overview .seatmap, #view-overview .ov-side > *'), { y: 16, step: 70 });
    $$('#seatmap .seat-row').forEach((row, i) =>
      Motion.rise($$('.seat.taken, .seat.wait', row), { y: 0, scale: .1, delay: 160 + i * 24, step: 38, duration: 340 }));
    Motion.grow($$('#seatmap .meter i'));
    Motion.rise($$('#ov-log .feed li'), { x: -8, y: 0, delay: 240, step: 40 });
  }

  // Student list.
  async function loadStudents() {
    const current = ticket('students');
    const q = $('#student-q').value.trim();
    let list;
    try {
      list = await api('GET', '/api/students' + (q ? '?q=' + encodeURIComponent(q) : ''));
    } catch (e) {
      if (current() && $('#student-list .skeleton')) renderError($('#student-list'), 'the students', loadStudents);
      return;
    }
    if (!current()) return;
    S.students = list;
    renderStudents();
    // the first one on screen: students are grouped by year
    const first = [1, 2, 3, 4].map(y => list.find(s => s.year === y)).find(Boolean);
    if (!S.sid && first) await selectStudent(first.id);
    else if (!S.sid) showNoStudent(true);
  }

  function renderStudents() {
    $('#student-count').textContent = S.students.length;
    if (!S.students.length) {
      render($('#student-list'), $('#student-q').value.trim() ? '<p class="empty">No student matches that search.</p>' : '<p class="empty">No students yet. Add the first one.</p>');
      return;
    }
    let html = '';
    [1, 2, 3, 4].forEach(y => {
      const group = S.students.filter(s => s.year === y);
      if (!group.length) return;
      html += '<div class="group-label">Year ' + y + '</div>' + group.map(s => {
        const share = s.total ? (s.passed / s.total * 100).toFixed(0) : 0;
        return '<button class="row" data-sid="' + esc(s.id) + '" data-key="s-' + esc(s.id) + '" aria-current="' + (s.id === S.sid) + '">' + monogram(s.name) +
          '<span class="body"><span class="line"><span class="title">' + esc(s.name) + '</span>' + (s.waiting ? '<span class="waits">' + s.waiting + ' waiting</span>' : '') + '</span>' +
          '<span class="sub"><span>' + esc(s.id) + '</span><span>' + s.credits + ' credits now</span></span>' +
          '<span class="progress" title="' + s.passed + ' of ' + s.total + ' credits passed"><i style="width:' + share + '%"></i></span></span></button>';
      }).join('');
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
    const work = $('#work');
    if (S.profile && S.profile.id !== id) { work.setAttribute('aria-busy', 'true'); work.classList.add('is-switching'); }
    await loadProfile();
    if (S.sid === id) {
      work.removeAttribute('aria-busy');
      work.classList.remove('is-switching');
      enterProfile();
    }
  }

  // An action only goes to the student whose profile is on screen.
  function profileReady() {
    return S.profile && S.profile.id === S.sid;
  }

  function enterProfile() {
    Motion.rise($$('#profile-head .who > *'), { y: 8, step: 45 });
    Motion.grow($$('#profile-head .cells .cell'), { step: 12 });
    enterTab();
  }

  function enterTab() {
    if (S.stab === 'plan') {
      Motion.rise($$('#pool .slip, #board .term'), { y: 14, step: 32 });
      chalk($('#board'), 280);
    } else if (S.stab === 'register') {
      Motion.rise($$('#stab-register .panel'), { step: 60 });
      Motion.rise($$('#timetable .tt-class'), { y: 0, scale: .6, delay: 140, step: 28 });
    } else if (S.stab === 'record') {
      Motion.rise($$('#record .panel, #stab-record .danger-zone'), { step: 60 });
    } else {
      Motion.rise($$('#log .log-row'), { x: -8, y: 0, step: 20 });
    }
  }

  function showStab(name) {
    setStab(name);
    enterTab();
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
      '<div class="who">' + monogram(p.name) + '<div><h1>' + esc(p.name) + '</h1><p>' + esc(p.id) + ', year ' + p.year + ', ' + p.credits + ' of ' + p.maxCredits + ' credits this term</p></div>' +
      '<button class="btn btn-sm" data-print data-key="print"><svg width="15" height="15" aria-hidden="true"><use href="#i-print"/></svg>Print plan</button></div>' +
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
    return '<select name="term" data-move="' + esc(code) + '" data-key="mv-' + esc(code) + '" aria-label="' + label + ' ' + esc(code) + '">' + opts + '</select>';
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
    const open = pool.filter(u => u.minTerm && u.minTerm <= max), blocked = pool.filter(u => !open.includes(u));
    // why a course cannot be added: a prerequisite is unplanned, or planned in the very last term
    const why = u => {
      if (!u.minTerm) return 'after ' + u.blockedBy.join(', ');
      const late = u.course.prereqs.filter(r => (plan.terms[max - 1] || { courses: [] }).courses.some(c => c.code === r));
      return 'needs ' + late.join(', ') + ' before term ' + max;
    };
    let tray = '<header><h2>Not planned</h2>' + (open.length ? '<span class="hint">Drag a course into a term, or use its menu. It can only go after its prerequisites.</span>' : '') + '</header>';
    if (open.length) tray += '<div class="tray-grid">' + open.map(u =>
      slip(u.course, '', 'From ' + termName(u.minTerm).toLowerCase(), moveSelect(u.course.code, 'Add', u.minTerm, max, 0, false), true)).join('') + '</div>';
    if (blocked.length) tray += '<div class="blocked"><h3>Waiting on prerequisites</h3><ul>' + blocked.map(u =>
      '<li title="' + esc(u.course.title) + '" style="view-transition-name:slip-' + esc(u.course.code) + '">' + tag(u.course.code) + ' ' + esc(why(u)) + '</li>').join('') + '</ul></div>';
    // always a drop target, so a planned course can be dragged back out
    if (!pool.length) tray += '<p class="tray-empty">' + (last ? 'Every remaining course has a term. Drop a course here to take it out of the plan.' : 'Nothing left to plan.') + '</p>';
    render($('#pool'), tray);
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
    if (!id || !profileReady()) return;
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

  async function autoPlan() {
    if (!profileReady()) return;
    const max = Number($('#plan-max').value);
    if (!Number.isInteger(max) || max < 6 || max > 22) { toast('Credits per term must be 6 to 22.', 'error'); return; }
    const placed = S.profile.plan.terms.some(t => t.courses.length);
    if (placed && !await confirmAction('Replace the current plan?', 'Plan all courses rebuilds every term for ' + S.profile.name + ' and replaces the courses placed by hand.', 'Replace plan')) return;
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
    let pointerPick = false;
    area.addEventListener('pointerdown', e => { pointerPick = !!e.target.closest('[data-move]'); });
    const commit = s => { if (s && s.value !== '') { const v = Number(s.value); s.value = ''; moveCourse(s.dataset.move, v); } };
    area.addEventListener('change', e => {
      const s = e.target.closest('[data-move]');
      if (s && pointerPick) commit(s);
    });
    area.addEventListener('keydown', e => {
      const s = e.target.closest('[data-move]');
      if (s && e.key === 'Enter') { e.preventDefault(); commit(s); }
    });
    area.addEventListener('focusout', e => {
      const s = e.target.closest && e.target.closest('[data-move]');
      if (s && !pointerPick) commit(s);
      pointerPick = false;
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
          '" aria-label="' + esc('Drop ' + c.code + ' ' + c.title + ', ' + slot(c)) + '" title="' + esc(c.code + ' ' + c.title + ', ' + slot(c)) + '. Select to drop."><b>' + esc(c.code) + '</b><span>' + esc(c.title) + '</span></button>';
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
      '</td><td>' + badge + '</td><td>' + esc(slot(c)) + '</td><td class="right">' + c.credits + '</td><td class="right"><button class="btn btn-sm btn-quiet danger" data-drop="' +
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

  // Forget the picked course; any check still on its way is ignored.
  function resetPreview() {
    S.regPick = null;
    ticket('check');
    $('#btn-register').disabled = true;
    const pv = $('#reg-preview');
    pv.className = 'preview';
    pv.textContent = 'Pick a course to see whether this student can take it.';
    if (S.profile) renderTimetable(S.profile);
  }

  function clearPick() {
    clearTimeout(searchTimer);
    $('#reg-q').value = '';
    closeOptions();
    resetPreview();
  }

  function closeOptions() {
    $('#reg-options').hidden = true;
    $('#reg-q').setAttribute('aria-expanded', 'false');
    $('#reg-q').removeAttribute('aria-activedescendant');
    S.regIndex = -1;
  }

  async function searchCourses() {
    const q = $('#reg-q').value.trim();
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
      : '<li class="hint" role="option" aria-disabled="true" aria-selected="false">No course has a word starting like that.</li>';
    ul.hidden = false;
    $('#reg-q').setAttribute('aria-expanded', 'true');
    if (S.regIndex >= 0) $('#reg-q').setAttribute('aria-activedescendant', 'opt-' + S.regIndex);
    else $('#reg-q').removeAttribute('aria-activedescendant');
  }

  async function pickCourse(code) {
    clearTimeout(searchTimer);
    closeOptions();
    const current = ticket('check'), student = S.sid;
    const c = S.all.find(x => x.code === code);
    S.regPick = code;
    $('#btn-register').disabled = true;
    $('#reg-q').value = code + (c ? ' ' + c.title : '');
    renderTimetable(S.profile);
    const pv = $('#reg-preview');
    let answer, refusal;
    try {
      answer = await api('POST', '/api/check', { student, course: code });
    } catch (e) {
      refusal = e;
    }
    if (!current() || S.sid !== student) return;   // something else was picked meanwhile
    if (refusal) {
      pv.className = 'preview bad';
      pv.textContent = refusal.status === 0 ? 'Server not responding.' : capitalize(refusal.message) + '.';
    } else {
      pv.className = 'preview ' + (answer.wouldWait ? 'wait' : 'ok');
      pv.textContent = answer.wouldWait
        ? 'Eligible, but the course is full: registering joins the waitlist (' + answer.waiting + ' waiting, higher years first).'
        : 'Eligible, and a seat is free.';
      $('#btn-register').disabled = false;
    }
  }

  function registerPicked() {
    const code = S.regPick, p = S.profile;
    if (!code || !p || p.id !== S.sid) return;
    once('register', async () => {
      const btn = $('#btn-register');
      btn.disabled = true;
      try {
        const r = await api('POST', '/api/register', { student: p.id, course: code });
        toast(r.status === 'enrolled'
          ? p.name + ' enrolled in ' + code + '.'
          : p.name + ' joined the ' + code + ' waitlist at position ' + r.position + '.', r.status === 'enrolled' ? undefined : 'warn');
        clearPick();
        await refreshAll();
      } catch (e) {
        failed(e);
        btn.disabled = false;
      }
    });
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
      const r = await api('POST', '/api/drop', { student: p.id, course: code });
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
  function levelGroups(list) {
    return [1, 2, 3, 4].map(l => ({ level: l, courses: (list || S.all).filter(c => Number(c.code[2]) === l) }))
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
        return '<label class="check-row' + (off ? ' off' : '') + '"><input type="checkbox" name="passed" data-passed="' + esc(c.code) + '" data-key="r-' + esc(c.code) + '"' +
          (done.has(c.code) ? ' checked' : '') + (off ? ' disabled' : '') + '><span>' + tag(c.code) + esc(c.title) +
          (why ? '<span class="why">' + esc(why) + '</span>' : '') + '</span></label>';
      }).join('') + '</div>').join(''));
  }

  async function setPassed(code, passed) {
    const id = S.sid;
    if (!profileReady()) return;
    try {
      const p = await api('POST', '/api/students/' + encodeURIComponent(id) + '/completed', { course: code, passed });
      if (S.sid === id) showProfile(p);
      loadStudents();
      loadLog();
    } catch (e) {
      failed(e);
      delete S.renderKeys.record;
      if (S.profile) renderRecord(S.profile);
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
      S.profile = null;
      setStab('plan');
      openDetail(false);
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
      '<label class="check-row"><input type="checkbox" name="completed" value="' + esc(c.code) + '"' + (S.picked.has(c.code) ? ' checked' : '') + '><span>' +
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
    await submitting('#student-form', async () => {
      const p = await api('POST', '/api/students', body);
      closeDialog($('#student-modal'));
      $('#student-q').value = '';
      S.sid = p.id;
      clearPick();   // the previous student's pick must not carry over
      setStab('plan');
      showProfile(p);
      setView('students');
      openDetail(true);
      toast('Added ' + p.name + ' as ' + p.id + '.');
      await Promise.all([loadStudents(), loadSummary(), loadLog()]);
      const row = $('[data-sid="' + CSS.escape(p.id) + '"]');
      if (row) row.scrollIntoView({ block: 'nearest' });
    }, err);
  }

  // Sends a dialog's form once, however often the button is pressed.
  function submitting(form, work, errorBox) {
    return once(form, async () => {
      const go = $(form + ' [type=submit]');
      go.disabled = true;
      go.classList.add('is-loading');
      try {
        await work();
      } catch (ex) {
        errorBox.textContent = capitalize(ex.message) + '.';
        errorBox.hidden = false;
      } finally {
        go.disabled = false;
        go.classList.remove('is-loading');
      }
    });
  }

  // Add course.
  async function openCourseForm() {
    await loadAllCourses();
    $('#course-form').reset();
    $('#cf-error').hidden = true;
    $$('#cf-days button').forEach(b => b.setAttribute('aria-pressed', 'false'));
    $('#cf-prereqs').innerHTML = S.all.map(c =>
      '<label class="check-row"><input type="checkbox" name="prerequisite" value="' + esc(c.code) + '"><span>' + tag(c.code) + esc(c.title) + '</span></label>').join('');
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
    await submitting('#course-form', async () => {
      const d = await api('POST', '/api/courses', body);
      closeDialog($('#course-modal'));
      toast('Added ' + d.course.code + ' ' + d.course.title + '.');
      await loadAllCourses();
      openCourse(d.course.code);
      await refreshAll();
    }, err);
  }

  // Catalog view.
  async function loadCourses() {
    const current = ticket('courses');
    const q = $('#course-q').value.trim();
    const params = [];
    if (q) params.push('q=' + encodeURIComponent(q));
    if (S.dept) params.push('dept=' + encodeURIComponent(S.dept));
    if (S.year) params.push('year=' + S.year);
    let list;
    try {
      list = await api('GET', '/api/courses' + (params.length ? '?' + params.join('&') : ''));
    } catch (e) {
      if (current() && $('#course-list .skeleton')) renderError($('#course-list'), 'the catalog', loadCourses);
      return;
    }
    if (!current()) return;
    S.courses = list;
    $('#catalog-how').textContent = q ? 'Trie prefix search: every word you type must start a word in the code or title.'
      : S.dept ? 'In-order walk of the AVL tree between "' + S.dept + '" and "' + S.dept + '~": codes come out sorted.'
        : 'In-order walk of the AVL tree: codes come out sorted with no sorting step.';
    render($('#course-list'), S.courses.length ? S.courses.map(c =>
      '<button class="row" data-code="' + esc(c.code) + '" data-key="c-' + esc(c.code) + '" aria-current="' + (c.code === S.code) + '">' +
      '<span class="body"><span class="line">' + tag(c.code) + '<span class="title">' + esc(c.title) + '</span></span>' +
      '<span class="sub"><span>' + esc(shortSlot(c)) + '</span>' + (c.waiting ? '<span class="waits">' + c.waiting + ' waiting</span>' : '') + seatsHtml(c) + '</span></span></button>').join('')
      : '<p class="empty">No course matches. Try fewer words or another filter.</p>');
    if (!list.length) {
      S.code = null;
      render($('#course-detail'), '<p class="empty">No course to show.</p>');
    } else if (!list.some(c => c.code === S.code)) {
      await selectCourse(list[0].code);
    }
  }

  async function selectCourse(code) {
    S.code = code;
    $$('#course-list .row').forEach(r => r.setAttribute('aria-current', String(r.dataset.code === code)));
    await loadCourse();
    if (S.code === code) enterCourse();
  }

  function enterCourse() {
    Motion.rise($$('#course-detail > *'), { y: 10, step: 55 });
    chalk($('#course-detail'), 260);
  }

  function press(group, key, value) {
    $$(group + ' button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset[key] === value)));
  }

  // From anywhere else in the app: show one course, whatever the list was filtered to.
  function openCourse(code) {
    $('#course-q').value = '';
    S.dept = '';
    S.year = '';
    press('#dept-filter', 'dept', '');
    press('#year-filter', 'year', '');
    S.code = code;
    setView('catalog');
    openDetail(true);
  }

  function nodeHtml(c, full) {
    return '<button class="node ' + dept(c.code) + (c.enrolled >= c.capacity ? ' full' : '') + '" data-node="' + esc(c.code) + '" data-course="' + esc(c.code) +
      '" data-key="n-' + esc(c.code) + '"><span class="node-top">' + tag(c.code) + (full ? seatsHtml(c) : '') + '</span><b>' + esc(c.title) + '</b></button>';
  }

  async function loadCourse() {
    const code = S.code;
    if (!code) return;
    let d;
    try {
      d = await api('GET', '/api/courses/' + encodeURIComponent(code));
    } catch (e) {
      if (e.status === 404 && S.code === code) { S.code = null; loadCourses(); }
      else if (S.code === code) renderError($('#course-detail'), 'this course', loadCourse);
      return;
    }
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

  function saveCapacity() {
    const cap = Number($('#cap-input').value), code = S.code;
    if (!Number.isInteger(cap) || cap < 1 || cap > 300) { toast('Seats must be a whole number from 1 to 300.', 'error'); return; }
    once('capacity', async () => {
      try {
        const r = await api('POST', '/api/courses/' + encodeURIComponent(code) + '/capacity', { capacity: cap });
        toast(code + ' now has ' + cap + ' seats' + (r.promoted ? '; ' + r.promoted + ' moved in from the waitlist.' : '.'));
        await refreshAll();
      } catch (e) {
        failed(e);
      }
    });
  }

  function changePrereq(action, requires) {
    const code = S.code;
    once('curriculum', async () => {
      try {
        S.graph = await api('POST', '/api/prereqs', { course: code, requires, action });
        toast(action === 'add' ? code + ' now requires ' + requires + '.' : code + ' no longer requires ' + requires + '. Undo is on the Curriculum view (U).');
        await refreshAll();
      } catch (e) {
        failed(e);
      }
    });
  }

  function undo() {
    once('curriculum', async () => {
      try {
        S.graph = await api('POST', '/api/undo');
        toast('Last curriculum change undone.');
        await refreshAll();
      } catch (e) {
        failed(e);
      }
    });
  }

  // Curriculum: one column per topological level. Each column is ordered by the
  // average position of its neighbours (barycentre sweeps), which untangles the lines.
  async function loadGraph() {
    try { S.graph = await api('GET', '/api/graph'); } catch (e) { if (!S.graph) renderError($('#graph'), 'the curriculum', loadGraph); return; }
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

  function enterGraph() {
    $$('#graph .level').forEach((level, i) => Motion.rise($$('h2, .node', level), { delay: i * 90, step: 28 }));
    Motion.draw($$('#graph .links path'), { delay: 260, step: 16 });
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
    const finding = (label, big, note) => '<div><dt>' + label + '</dt>' + big + '<dd>' + note + '</dd></div>';
    const plain = text => '<dd class="big">' + text + '</dd>';
    const faster = n => '<dd class="big" data-count="' + n + '">' + fmt(n) + '\u00d7 faster</dd>';
    $('#bench-findings').innerHTML =
      finding('AVL tree against plain tree', faster(Math.round(last.bstMs / Math.max(last.avlMs, 0.001))), last.avlMs.toFixed(1) + ' ms against ' + fmt(Math.round(last.bstMs)) + ' ms') +
      finding('Tree height at ' + fmt(last.n) + ' keys', plain(last.avlHeight + ' against ' + fmt(last.bstHeight)), 'The plain tree turns into a list') +
      finding('Trie against scanning titles', faster(Math.round(last.scanMs / Math.max(last.trieMs, 0.001))),
        b.rows.every(r => r.agree) ? 'Identical matches in every run' : 'Results differed; see the table');
    $('#bench-table').innerHTML = '<table><thead><tr><th>n</th><th class="right">AVL height</th><th class="right">BST height</th><th class="right">AVL ms</th>' +
      '<th class="right">BST ms</th><th class="right">Trie ms</th><th class="right">Scan ms</th><th class="right">Matches</th></tr></thead><tbody>' +
      b.rows.map(r => '<tr><td>' + fmt(r.n) + '</td>' + [r.avlHeight, fmt(r.bstHeight), r.avlMs.toFixed(2), r.bstMs.toFixed(1), r.trieMs.toFixed(3), r.scanMs.toFixed(1),
        fmt(r.hits) + (r.agree ? '' : ' (differs)')].map(v => '<td class="right">' + v + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
    drawBench();
    enterBench();
  }

  function enterBench() {
    if (!S.bench) return;
    Motion.rise($$('#bench-findings > div, #bench-results .charts > *, #bench-table'), { step: 60 });
    Motion.draw($$('#bench-results polyline'), { delay: 260, step: 120, duration: 900 });
    $$('#bench-findings [data-count]').forEach(el => Motion.count(el, Number(el.dataset.count), v => fmt(v) + '\u00d7 faster'));
  }

  async function runBench() {
    const btn = $('#btn-bench'), note = $('#bench-empty');
    btn.disabled = true;
    btn.classList.add('is-loading');
    btn.textContent = 'Running';
    if (!S.bench) note.textContent = 'Running. The plain tree at 16,000 keys takes about a second.';
    S.benching = true;
    try {
      S.bench = await api('GET', '/api/benchmark?max=' + $('#bench-max').value, undefined, 60000);
      renderBench();
    } catch (e) {
      if (!S.bench) note.textContent = 'The benchmark did not finish: ' + e.message + '. Run it again.';
      failed(e);
    } finally {
      S.benching = false;
      btn.disabled = false;
      btn.classList.remove('is-loading');
      btn.textContent = 'Run benchmark';
    }
  }

  // Shared.
  async function refreshAll() {
    await loadAllCourses();
    const jobs = [loadStudents(), loadLog(), loadGraph(), loadSummary()];
    if (S.sid) jobs.push(loadProfile());
    if (S.view === 'overview') jobs.push(loadOverview());
    if (S.view === 'catalog') jobs.push(loadCourses(), loadCourse());
    await Promise.all(jobs);
  }

  function setView(view) {
    S.view = view;
    $$('[data-view]').forEach(t => {
      if (t.dataset.view === view) t.setAttribute('aria-current', 'page');
      else t.removeAttribute('aria-current');
    });
    VIEWS.forEach(v => { $('#view-' + v).hidden = v !== view; });
    if (view === 'overview') loadOverview().then(() => { if (S.view === 'overview') enterOverview(); });
    if (view === 'students') {
      drawLinks($('#board'));
      Motion.rise($$('#student-list .row'), { x: -10, y: 0, step: 20 });
      if (S.profile) enterProfile();
      else loadStudents();
    }
    if (view === 'catalog') {
      Motion.rise($$('#course-list .row'), { x: -10, y: 0, step: 20 });
      loadCourses();
      const code = S.code;
      loadCourse().then(() => { if (code && S.code === code) enterCourse(); });
    }
    if (view === 'graph') loadGraph().then(enterGraph);
    if (view === 'bench') { drawBench(); enterBench(); }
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
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    Motion.reveal(() => setTheme(next, true), $('#btn-theme'));
  }

  function openExport() {
    const p = S.sid && S.profile;
    $('#btn-print').disabled = !p;
    $('#print-who').textContent = p ? 'For ' + p.name + ' (' + p.id + '), ready to hand over' : 'Pick a student first';
    openDialog($('#export-modal'));
  }

  // A plain page for paper: the dark board does not print well.
  function fillPrintSheet() {
    const sheet = $('#print-sheet'), p = S.sid && S.profile;
    if (!p) { sheet.innerHTML = '<h1>CourseFlow</h1><p>Pick a student to print their semester plan.</p>'; return; }
    const credits = list => list.reduce((n, c) => n + c.credits, 0);
    const part = (title, list) => !list.length ? '' : '<h2>' + title + ', ' + credits(list) + ' credits</h2><table><thead><tr><th>Code</th><th>Course</th><th>Meets</th><th>Credits</th></tr></thead><tbody>' +
      list.map(c => '<tr><td>' + esc(c.code) + '</td><td>' + esc(c.title) + '</td><td>' + esc(slot(c)) + '</td><td>' + c.credits + '</td></tr>').join('') + '</tbody></table>';
    const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    sheet.innerHTML = '<h1>Semester plan: ' + esc(p.name) + '</h1><p>' + esc(p.id) + ', year ' + p.year + '. ' + p.progress.passed + ' of ' +
      p.progress.total + ' credits passed. Printed ' + today + '.</p>' +
      part('This term', p.enrolled) + part('Waitlisted', p.waiting.map(w => w.course)) +
      p.plan.terms.map((t, i) => part(termName(i + 1), t.courses)).join('') +
      part('Not planned yet', p.plan.unplanned.map(u => u.course)) +
      (p.completed.length ? '<h2>Already passed</h2><p>' + esc(p.completed.join(', ')) + '</p>' : '');
  }

  function printPlan() {
    if ($('#export-modal').open) closeDialog($('#export-modal'));
    fillPrintSheet();
    window.print();
  }

  async function resetAll() {
    if (!await confirmAction('Reset all data?', 'Added students and courses, registrations and plans are discarded, and the catalog file is loaded again.', 'Reset')) return;
    try {
      await api('POST', '/api/reset');
      S.sid = null;
      S.profile = null;
      S.code = null;
      setStab('plan');
      openDetail(false);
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
    if (!S.keysOn && e.key !== '?') return;
    const k = e.key.toLowerCase();
    if (e.repeat && k !== 'j' && k !== 'k') return;   // holding a key must not repeat an action
    if (k >= '1' && k <= String(VIEWS.length) && k.length === 1) setView(VIEWS[Number(k) - 1]);
    else if (k === 'e') openExport();
    else if (k === 'n') { if (S.view === 'catalog') openCourseForm(); else openStudentForm(); }
    else if (k === '/') {
      const target = { students: '#student-q', catalog: '#course-q' }[S.view];
      if (target) $(target).focus();
    }
    else if (k === 'p') { setStab('plan'); setView('students'); openDetail(true); }
    else if (k === 'r') { setStab('register'); setView('students'); openDetail(true); $('#reg-q').focus(); }
    else if (k === 'a') { if (S.view === 'students' && S.profile) { setStab('plan'); autoPlan(); } }
    else if (k === 'j' || k === 'k') {
      const dir = k === 'j' ? 1 : -1;
      if (S.view === 'students') stepList('#student-list .row', 'sid', dir, selectStudent);
      else if (S.view === 'catalog') stepList('#course-list .row', 'code', dir, selectCourse);
    }
    else if (k === 'u') { if (S.view === 'graph' && S.graph && S.graph.canUndo) undo(); }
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
    if (!S.benching && !document.hidden) await loadSummary();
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
      b.addEventListener('click', () => showStab(b.dataset.stab));
      b.addEventListener('keydown', e => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        const next = tabs[(i + step + tabs.length) % tabs.length];
        showStab(next.dataset.stab);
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

    $('#reg-q').addEventListener('input', () => {
      if (S.regPick) resetPreview();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(searchCourses, 120);
    });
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
    const keys = $('#keys-on');
    keys.checked = S.keysOn;
    keys.addEventListener('change', () => {
      S.keysOn = keys.checked;
      try { localStorage.setItem('courseflow-keys', keys.checked ? 'on' : 'off'); } catch (e) { /* storage blocked */ }
    });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', e => {
      let stored = null;
      try { stored = localStorage.getItem('courseflow-theme'); } catch (err) { /* storage blocked */ }
      if (!stored) document.documentElement.dataset.theme = e.matches ? 'dark' : 'light';
    });
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light', false);
    $$('[data-view]').forEach(t => t.addEventListener('click', () => setView(t.dataset.view)));
    $$('[data-back]').forEach(b => b.addEventListener('click', () => openDetail(false)));
    bindStudentView();
    bindForms();
    document.addEventListener('click', e => {
      if (e.target.closest('[data-export]')) { openExport(); return; }
      if (e.target.closest('[data-print]')) { printPlan(); return; }
      if (e.target.closest('a[download]')) { toast('Download started.'); return; }
      const drop = e.target.closest('[data-drop]');
      if (drop) { dropCourse(drop.dataset.drop); return; }
      const pickBtn = e.target.closest('[data-pick]');
      if (pickBtn) { pickCourse(pickBtn.dataset.pick); $('#reg-q').focus(); return; }
      const unreq = e.target.closest('[data-unreq]');
      if (unreq) { changePrereq('remove', unreq.dataset.unreq); return; }
      const courseChip = e.target.closest('[data-course]');
      if (courseChip) { openCourse(courseChip.dataset.course); return; }
      const stu = e.target.closest('[data-open-student]');
      if (stu) { setView('students'); selectStudent(stu.dataset.openStudent); openDetail(true); return; }
      if (e.target.closest('#cap-save')) saveCapacity();
      if (e.target.closest('#req-add-btn')) changePrereq('add', $('#req-add').value);
    });
    $('#course-q').addEventListener('input', debounce(loadCourses, 150));
    $('#course-list').addEventListener('click', e => {
      const b = e.target.closest('[data-code]');
      if (b) { selectCourse(b.dataset.code); openDetail(true); }
    });
    [['#dept-filter', 'dept'], ['#year-filter', 'year']].forEach(([sel, key]) => {
      $(sel).addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        S[key] = b.dataset[key];
        press(sel, key, b.dataset[key]);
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
    window.addEventListener('beforeprint', fillPrintSheet);
    Motion.slider($('.views'), '[aria-current="page"]');
    Motion.slider($('.subtabs'), '[aria-selected="true"]');
    ['#dept-filter', '#year-filter', '#sf-year'].forEach(id => Motion.slider($(id), '[aria-pressed="true"]'));
    window.addEventListener('resize', () => {
      drawBench();
      if ($('#chain')) drawLinks($('#chain'));
    });
    document.fonts.ready.then(() => ['board', 'graph'].forEach(id => drawLinks($('#' + id))));
    refreshAll().then(() => { if (S.view === 'overview') enterOverview(); });
    heartbeat();
  }

  init();
})();
