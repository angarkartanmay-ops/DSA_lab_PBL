(function () {
  'use strict';

  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const FIRST_HOUR = 8, LAST_HOUR = 18;
  const VIEWS = ['overview', 'programs', 'students', 'sections', 'catalog', 'graph', 'bench'];
  const SEAT_LIMIT = 24;   // above this the seat chart draws a bar, not seats
  const NUMERALS = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
  const OPTIONS_SHOWN = 6;   // longer choose-one lists start folded
  const CODE = /^[A-Z]{2}[1-4][0-9]{2}[A-Z]{0,3}$/;
  // What the two letters of a code stand for, as listed in the scheme book.
  const SUBJECTS = {
    MA: 'Mathematics', PY: 'Physics', CM: 'Chemistry', HS: 'Humanities and Social Sciences',
    CS: 'Computer Science & Engineering', CI: 'CSE, AI & Machine Learning', CD: 'CSE, Data Science', CY: 'CSE, Cyber Security',
    BT: 'Biotechnology', AS: 'Aerospace Engineering', CH: 'Chemical Engineering', IM: 'Industrial Engineering & Management', ET: 'Electronics & Telecommunication', EI: 'Electronics & Instrumentation',
    AI: 'AI & Machine Learning', IS: 'Information Science & Engineering',
    EC: 'Electronics & Communication', EE: 'Electrical & Electronics', ME: 'Mechanical Engineering', CV: 'Civil Engineering'
  };
  // What to do next, for refusals where the server's sentence alone leaves that open.
  const NEXT_STEP = {
    program: 'Students can only take courses from their own program.',
    choice: 'Only one course counts for this row of the scheme.',
    semester: 'If it runs in a later semester, put it in the semester plan instead.'
  };
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const S = {
    keysOn: (() => { try { return localStorage.getItem('courseflow-keys') !== 'off'; } catch (e) { return true; } })(),
    students: [],
    sid: null,
    profile: null,
    all: [],          // every course, for pickers and the record
    programs: [],     // the 13 programs with their scheme rows
    pcode: null,      // program shown on the Programs view
    folds: new Set(), // option lists the person has opened
    ctab: 'syllabus', // open tab of the course detail
    syllabus: null,   // syllabus.json, once it has loaded
    stab: 'plan',
    courses: [],
    code: null,
    dept: '',
    semester: '',
    program: '',
    linkedOnly: false,
    find: {},         // filters of the student list, by their name in the API
    classes: null,    // every branch and year with its sections
    secStudents: [],  // students of the classes on the Sections view
    secUndo: false,
    bulk: null,       // who "Register students together" is about
    graphProgram: 'CS',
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

  function course(code) {
    return S.all.find(c => c.code === code);
  }

  function semWord(n) {
    return !n ? 'any semester' : NUMERALS[n] ? 'semester ' + NUMERALS[n] : 'extra semester';
  }

  function semesterName(n) {
    return capitalize(semWord(n));
  }

  // "semesters I to IV" for [1, 2, 3, 4]
  function semesterSpan(list) {
    if (list.length < 2) return list.map(semWord).join('');
    return 'semesters ' + NUMERALS[list[0]] + (list.length > 2 ? ' to ' : ' and ') + NUMERALS[list[list.length - 1]];
  }

  // Audit courses have to be passed but carry no credits.
  function creditText(n) {
    return n ? plural(n, 'credit') : 'Audit';
  }

  // Scheme rows. A row with one option is compulsory, with several it is a choice.
  function programOf(code) {
    return S.programs.find(p => p.code === code);
  }

  function schemeRows(program) {
    return program ? program.semesters.flatMap(m => m.rows.map(r => Object.assign({ semester: m.semester }, r))) : [];
  }

  function rowOf(program, code) {
    return schemeRows(program).find(r => r.options.includes(code));
  }

  function choiceName(program, code) {
    const r = rowOf(program, code);
    return r && r.options.length > 1 ? r.title : '';
  }

  // Courses that no program lists, such as ones added here: open to everybody.
  function looseCourses() {
    const listed = new Set(S.programs.flatMap(p => schemeRows(p).flatMap(r => r.options)));
    return S.all.filter(c => !listed.has(c.code));
  }

  // CS113ATA and CS123ATA are one course under a code for each semester.
  function twinOf(code) {
    const c = course(code), flip = { 1: '2', 2: '1', 3: '4', 4: '3' }[code[3]];
    const t = c && flip && course(code.slice(0, 3) + flip + code.slice(4));
    return t && t.title === c.title ? t.code : null;
  }

  // The course in `held` that already fills this one's place in the scheme.
  function rivalOf(program, code, held) {
    const r = rowOf(program, code), twin = twinOf(code);
    return (r && r.options.find(o => o !== code && held.has(o))) || (twin && held.has(twin) ? twin : null);
  }

  // Term 1 falls in the student's next semester, term 2 in the one after, and so on.
  function termSemester(p, t) {
    return p.plan.nextSemester + t - 1;
  }

  // Odd semesters run in one half of the year and even ones in the other, and
  // nobody takes a course from a semester they have not reached.
  function runsIn(c, semester) {
    return !c || !c.semester || (c.semester <= semester && (semester - c.semester) % 2 === 0);
  }

  function fitsTerm(p, c, t) {
    return runsIn(c, termSemester(p, t));
  }

  // 1 while the odd semesters are being taught, 0 while the even ones are.
  function parity() {
    const s = S.profile || S.students.find(x => x.semester);
    return s && s.semester ? s.semester % 2 : 1;
  }

  // Semesters that hold at least one course.
  function semesters() {
    return Array.from(new Set(S.all.map(c => c.semester).filter(Boolean))).sort((a, b) => a - b);
  }

  // The 2022 scheme has other rules and codes, so its courses carry a label.
  function schemeOf(code) {
    const p = S.programs.find(x => rowOf(x, code));
    return p ? String(p.scheme || '') : '';
  }

  // Long lists of options are folded. What the person opened stays open.
  function fold(key, count, body) {
    if (count <= OPTIONS_SHOWN) return body;
    return '<details class="fold" data-fold="' + esc(key) + '"' + (S.folds.has(key) ? ' open' : '') + '><summary>' + plural(count, 'option') + '</summary>' + body + '</details>';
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
    constructor(message, status, reason) {
      super(message);
      this.status = status;
      this.reason = reason || '';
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
    if (!res.ok) throw new ApiError((data && data.error) || res.statusText, res.status, data && data.reason);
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

  function refusal(e) {
    if (e.status === 0) return 'Server not responding.';
    return capitalize(e.message) + '.' + (NEXT_STEP[e.reason] ? ' ' + NEXT_STEP[e.reason] : '');
  }

  function failed(e) {
    toast(refusal(e), 'error');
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
    let courses, programs;
    try { [courses, programs] = await Promise.all([api('GET', '/api/courses'), api('GET', '/api/programs')]); } catch (e) {
      if (!S.programs.length) renderError($('#program-list'), 'the programs', refreshAll);
      return;
    }
    S.all = courses;
    S.programs = programs;
    if (!programOf(S.pcode)) S.pcode = programs.length ? byStream().flatMap(g => g.programs)[0].code : null;
    renderFilters();
    renderPrograms();
  }

  function byStream() {
    const groups = [];
    S.programs.forEach(p => {
      let g = groups.find(x => x.stream === p.stream);
      if (!g) groups.push(g = { stream: p.stream, programs: [] });
      g.programs.push(p);
    });
    return groups;
  }

  function programOptions(first) {
    return '<option value="">' + first + '</option>' + byStream().map(g => '<optgroup label="' + esc(g.stream) + '">' + g.programs.map(p =>
      '<option value="' + esc(p.code) + '">' + esc(p.code + ' ' + p.name) + '</option>').join('') + '</optgroup>').join('');
  }

  // The filters list what the data holds: every program and every department with a course.
  function renderFilters() {
    const fill = (sel, html, key) => {
      const el = $(sel);
      if (S.renderKeys[el.id] !== html) { S.renderKeys[el.id] = html; el.innerHTML = html; }
      el.value = S[key];
      if (el.value !== S[key]) { S[key] = ''; el.value = ''; }
    };
    const depts = Array.from(new Set(S.all.map(c => c.code.slice(0, 2)))).sort();
    fill('#dept-filter', '<option value="">All depts</option>' + depts.map(d =>
      '<option value="' + esc(d) + '">' + esc(d + (SUBJECTS[d] ? ' ' + SUBJECTS[d] : '')) + '</option>').join(''), 'dept');
    const box = $('#semester-filter'), want = [''].concat(semesters().map(String));
    if (!want.includes(S.semester)) S.semester = '';
    if (want.join() !== $$('button', box).map(b => b.dataset.semester).join()) {
      $$('button', box).forEach(b => b.remove());
      want.forEach(n => {
        const b = document.createElement('button');
        b.dataset.semester = n;
        b.textContent = NUMERALS[n] || 'All';
        b.setAttribute('aria-label', n ? semesterName(n) : 'All semesters');
        b.setAttribute('aria-pressed', String(n === S.semester));
        box.appendChild(b);
      });
    }
    fill('#program-filter', programOptions('All programs'), 'program');
    fill('#graph-program', programOptions('All programs'), 'graphProgram');
    renderStudentFilters();
  }

  // Programs: the scheme of each one, semester by semester.
  function renderPrograms() {
    render($('#program-list'), byStream().map(g => '<div class="group-label">' + esc(g.stream) + '</div>' + g.programs.map(p =>
      '<button class="row" data-program="' + esc(p.code) + '" data-key="p-' + esc(p.code) + '" aria-current="' + (p.code === S.pcode) + '">' +
      '<span class="monogram" aria-hidden="true">' + esc(p.code) + '</span><span class="body"><span class="program-name">' + esc(p.name) + '</span>' +
      '<span class="sub"><span>' + capitalize(semesterSpan(p.semesters.map(m => m.semester))) + ', ' + esc(p.scheme) + ' scheme</span></span></span></button>').join('')).join(''));
    renderProgram();
  }

  function badge(scheme) {
    return scheme ? '<span class="badge' + (String(scheme) === '2022' ? ' older' : '') + '">' + esc(scheme) + ' scheme</span>' : '';
  }

  function schemeTable(p, m) {
    const ltp = c => c && c.ltp ? c.ltp.join('-') : '';
    const credits = n => n ? String(n) : '<span class="audit" title="Has to be passed, carries no credits">Audit</span>';
    const rows = m.rows.map(r => {
      const options = r.options.map(o => course(o) || { code: o, title: '' });
      const link = c => '<button class="link" data-course="' + esc(c.code) + '" data-key="sch-' + esc(c.code) + '">' + esc(c.title || r.title) + '</button>';
      if (options.length === 1) {
        return '<tr><td class="no">' + r.no + '</td><td>' + tag(options[0].code) + '</td><th scope="row">' + link(options[0]) + '</th><td>' + ltp(options[0]) + '</td><td class="right">' + credits(r.credits) + '</td></tr>';
      }
      const same = options.every(o => ltp(o) === ltp(options[0]));
      return '<tr class="choice"><td class="no">' + r.no + '</td><td class="one-of">Choose 1</td><th scope="row">' + esc(r.title) + '</th><td>' + (same ? ltp(options[0]) : '') + '</td><td class="right">' + credits(r.credits) + '</td></tr>' +
        '<tr class="options-row"><td></td><td colspan="4">' + fold('scheme-' + p.code + m.semester + r.no, options.length,
          '<ul class="option-list">' + options.map(c => '<li>' + tag(c.code) + link(c) + (same ? '' : '<span class="hint">' + ltp(c) + '</span>') + '</li>').join('') + '</ul>') + '</td></tr>';
    }).join('');
    return '<section class="panel scheme"><div class="panel-title"><h2>' + semesterName(m.semester) + '</h2>' + (m.cycle ? '<span class="hint">' + esc(m.cycle) + ' cycle</span>' : '') + '</div>' +
      '<table><caption class="sr">Courses of ' + semWord(m.semester) + '</caption><thead><tr><th scope="col">No.</th><th scope="col">Code</th><th scope="col">Course</th>' +
      '<th scope="col"><abbr title="Lecture, tutorial and practical credits">L-T-P</abbr></th><th scope="col" class="right">Credits</th></tr></thead><tbody>' + rows +
      '</tbody><tfoot><tr><td></td><td></td><th scope="row">Semester total</th><td></td><td class="right">' + m.credits + '</td></tr></tfoot></table></section>';
  }

  function renderProgram() {
    const p = programOf(S.pcode);
    if (!p) return;
    render($('#program-detail'), '<div class="detail-head"><div><span class="tag">' + esc(p.code) + '</span><h1>' + esc(p.name) + '</h1><p class="hint">' + esc(p.stream) + '. ' +
      p.credits + ' credits in ' + semesterSpan(p.semesters.map(m => m.semester)) + '. ' + badge(p.scheme) + '</p></div><button class="btn" data-program-courses="' + esc(p.code) + '">Show in catalog</button></div>' +
      '<div class="schemes">' + p.semesters.map(m => schemeTable(p, m)).join('') + '</div>');
    renderSource();
  }

  // The book a semester was taken from: the one most of its courses are printed in.
  function bookOf(p, m) {
    const own = p.code.toLowerCase().slice(0, 2), votes = {};
    m.rows.forEach(r => r.options.forEach(o => {
      const s = syllabusOf(o);
      if (s) [s.source].concat(s.alsoIn || []).forEach(k => { votes[k] = (votes[k] || 0) + 1; });
    }));
    return Object.keys(votes).sort((a, b) => votes[b] - votes[a] || b.startsWith(own) - a.startsWith(own))[0];
  }

  function bookLink(src, page) {
    if (!src || !/^https:\/\//.test(src.url || '')) return '';
    const pdf = /\.pdf$/i.test(src.url);
    return '<a href="' + esc(src.url + (pdf && page ? '#page=' + Number(page) : '')) + '" target="_blank" rel="noopener noreferrer">' + (pdf ? 'Open the PDF' : 'Find it on the college site') + '</a>';
  }

  function bookName(src) {
    return esc(src.title + (src.edition ? ', ' + src.edition : ''));
  }

  function renderSource() {
    const p = programOf(S.pcode), sources = S.syllabus && S.syllabus.sources, books = {};
    if (!p) return;
    if (sources) p.semesters.forEach(m => { const k = bookOf(p, m); if (sources[k]) (books[k] = books[k] || []).push(m.semester); });
    render($('#program-source'), '<h2>Source</h2>' + (Object.keys(books).map(k => '<p>' + capitalize(semesterSpan(books[k])) + ': ' + bookName(sources[k]) + '. ' + bookLink(sources[k]) + '</p>').join('') ||
        '<p>The source details could not be loaded.</p>') +
      '<p>The project has the college\u2019s books for semesters I and II of all 13 programs, III and IV of CS, CD, CI and CY (2025 scheme), and VII and VIII of CS (2022 scheme, listed on its own). Other semesters are not shown.</p>' +
      '<p>Seats, timetable slots, students and prerequisite links are sample data for this project, not from the college. This is a student project, not an official RVCE site.</p>');
  }

  function selectProgram(code) {
    S.pcode = code;
    renderPrograms();
    enterProgram();
  }

  function enterProgram() {
    Motion.rise($$('#program-detail .detail-head, #program-detail .scheme, #program-source'), { y: 10, step: 55 });
  }

  // The syllabus file is read once, when something first needs it.
  let syllabusJob = null;
  function loadSyllabus() {
    if (S.syllabus) return Promise.resolve(S.syllabus);
    if (!syllabusJob) {
      syllabusJob = api('GET', '/syllabus.json', undefined, 15000)
        .then(d => { S.syllabus = d && d.courses ? d : null; }, () => {})
        .then(() => { syllabusJob = null; return S.syllabus; });
    }
    return syllabusJob;
  }

  // Overview: every course that runs now as a chart of its seats.
  async function loadOverview() {
    const current = ticket('overview');
    let courses, summary, log, waiting, attention;
    try {
      [courses, summary, log, attention] = await Promise.all([api('GET', '/api/courses'), api('GET', '/api/summary'), api('GET', '/api/log'), api('GET', '/api/attention')]);
      const got = await Promise.allSettled(courses.filter(c => c.waiting).map(c => api('GET', '/api/courses/' + encodeURIComponent(c.code))));
      waiting = got.filter(r => r.status === 'fulfilled').map(r => r.value);
    } catch (e) {
      if (current() && !S.renderKeys.seatmap) { renderError($('#seatmap'), 'the seat chart', loadOverview); renderError($('#ov-attention'), 'the students to look at', loadOverview); renderError($('#ov-waiting'), 'the waitlists', loadOverview); renderError($('#ov-log'), 'recent activity', loadOverview); }
      return;
    }
    if (!current()) return;

    const running = c => !c.semester || c.semester % 2 === parity();
    const now = courses.filter(running), later = courses.filter(c => !running(c));
    const full = now.filter(c => c.enrolled >= c.capacity).length, seats = now.reduce((n, c) => n + c.capacity, 0);
    render($('#ov-lead'), '<b>' + summary.seatsTaken + '</b> of ' + fmt(seats) + ' seats are taken across the ' + plural(now.length, 'course') + ' running this term. ' +
      (summary.waiting ? '<b>' + summary.waiting + '</b> ' + (summary.waiting === 1 ? 'request is' : 'requests are') + ' waiting for a seat' : 'Nobody is waiting for a seat') +
      (full ? ', and <b>' + full + '</b> ' + (full === 1 ? 'course is' : 'courses are') + ' full.' : '.'));

    // courses nobody has asked for are folded once there are many of them
    const quiet = c => !c.enrolled && !c.waiting;
    const group = g => {
      const empty = g.courses.filter(quiet), few = empty.length <= 8, key = 'seats-' + g.semester;
      return '<div class="seat-level"><h3>' + semesterName(g.semester) + '</h3>' + (few ? g.courses : g.courses.filter(c => !quiet(c))).map(seatRow).join('') +
        (few ? '' : '<details data-fold="' + key + '"' + (S.folds.has(key) ? ' open' : '') + '><summary>' + empty.length + ' courses with every seat free</summary>' + empty.map(seatRow).join('') + '</details>') + '</div>';
    };
    render($('#seatmap'), bySemester(now).map(group).join('') +
      (later.length ? '<details class="seat-level" data-fold="seats-later"' + (S.folds.has('seats-later') ? ' open' : '') + '><summary>Not running this term: ' + plural(later.length, 'course') + ' of ' + (parity() ? 'even' : 'odd') + ' semesters</summary>' +
        bySemester(later).map(g => '<h3>' + semesterName(g.semester) + '</h3>' + g.courses.map(seatRow).join('')).join('') + '</details>' : ''));

    renderAttention(attention);
    render($('#ov-waiting'), waiting.length ? waiting.map(d =>
      '<div class="wait-item"><div class="line">' + tag(d.course.code) + '<button class="link" data-course="' + esc(d.course.code) + '">' + esc(d.course.title) + '</button></div><div class="wait-who"><p>' +
      d.waitlist.slice(0, 3).map(p => p.position + '. ' + esc(p.name)).join(', ') + (d.waitlist.length > 3 ? ' and ' + (d.waitlist.length - 3) + ' more' : '') + '</p>' + moreSeats(d.course) + '</div></div>').join('')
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

  // Links to the students somebody should look at.
  function renderAttention(a) {
    const item = (n, text, show) => n ? '<li><button class="link" ' + show + '><b>' + n + '</b> ' + text(n) + '</button></li>' : '';
    const show = filter => 'data-show="' + esc(JSON.stringify(filter)) + '"';
    const people = n => n === 1 ? 'student' : 'students';
    const html = item(a.waiting, n => people(n) + ' waiting for a seat', show({ status: 'waiting' })) +
      item(a.idle, n => people(n) + ' without a course this term', show({ status: 'idle' })) +
      item(a.backlog, n => people(n) + ' with courses left from earlier semesters', show({ status: 'backlog' })) +
      item(a.unsectioned, n => people(n) + ' not in a section', show({ section: 'none' }));
    render($('#ov-attention'), html ? '<ul class="attention">' + html + '</ul>' : '<p class="hint">Nothing needs attention.</p>');
  }

  // The seats that would clear a waitlist, if the course may have that many.
  function moreSeats(c) {
    const want = c.enrolled + c.waiting;
    return want > 300 ? '' : '<button class="btn btn-sm" data-more-seats="' + esc(c.code) + '" data-capacity="' + want + '" data-key="seats-' + esc(c.code) + '" data-needs-server>Add ' + plural(want - c.capacity, 'seat') + '</button>';
  }

  function addSeats(code, capacity) {
    once('capacity', async () => {
      try {
        const r = await api('POST', '/api/courses/' + encodeURIComponent(code) + '/capacity', { capacity });
        toast(code + ' now has ' + capacity + ' seats; ' + r.promoted + ' moved in from the waitlist.');
        await refreshAll();
      } catch (e) {
        failed(e);
      }
    });
  }

  // Student filters. The names are those of the API, so one object describes
  // a list, its export and a registration for everybody in it.
  function studentFilter() {
    const f = {}, q = $('#student-q').value.trim();
    if (q) f.q = q;
    ['program', 'year', 'section', 'course', 'with', 'status', 'sort'].forEach(k => { if (S.find[k] && (k !== 'with' || S.find.course)) f[k] = S.find[k]; });
    return f;
  }

  function filterActive() {
    return Object.keys(studentFilter()).some(k => k !== 'sort');
  }

  function queryOf(filter) {
    const q = new URLSearchParams(filter).toString();
    return q ? '?' + q : '';
  }

  function className(program, year, section) {
    return (program ? program + ' ' : '') + 'year ' + year + (section ? ', ' + section : '');
  }

  function describeFilter(f) {
    const say = [];
    if (f.program) say.push((programOf(f.program) || { name: f.program }).name + ' (' + f.program + ')');
    if (f.year) say.push('year ' + f.year);
    if (f.section) say.push(f.section === 'none' ? 'not in a section' : 'section ' + f.section);
    if (f.course) say.push({ enrolled: 'taking ', waiting: 'waiting for ', passed: 'passed ', eligible: 'able to register for ' }[f.with] + f.course);
    if (f.course && !f.with) say[say.length - 1] = 'with ' + f.course;
    if (f.status) say.push({ waiting: 'on a waitlist', idle: 'no course yet', backlog: 'with a backlog' }[f.status]);
    if (f.q) say.push('matching \u201c' + f.q + '\u201d');
    return say.length ? say.join(', ') : 'every student';
  }

  // Courses by semester, only those of one program if given.
  function courseOptions(first, program) {
    const p = programOf(program), own = p && new Set(p.semesters.flatMap(m => m.rows.flatMap(r => r.options)));
    const listed = S.all.filter(c => !own || own.has(c.code) || (S.inScheme && !S.inScheme.has(c.code)));
    return '<option value="">' + first + '</option>' + bySemester(listed).map(g => '<optgroup label="' + semesterName(g.semester) + '">' + g.courses.map(c =>
      '<option value="' + esc(c.code) + '">' + esc(c.code + ' ' + c.title) + '</option>').join('') + '</optgroup>').join('');
  }

  function renderStudentFilters() {
    if (!S.classes) return;
    const letters = new Set();
    let loose = 0;
    S.classes.forEach(c => {
      if ((S.find.program && c.program !== S.find.program) || (S.find.year && String(c.year) !== S.find.year)) return;
      c.sections.forEach(x => letters.add(x.name));
      loose += c.unassigned;
    });
    S.inScheme = new Set(S.programs.flatMap(p => p.semesters.flatMap(m => m.rows.flatMap(r => r.options))));
    const options = {
      program: programOptions('All branches'),
      section: '<option value="">All sections</option>' + Array.from(letters).sort().map(x => '<option value="' + x + '">Section ' + x + '</option>').join('') + (loose ? '<option value="none">No section</option>' : ''),
      course: courseOptions('All courses', S.find.program)
    };
    $$('#student-filters select').forEach(el => {
      const key = el.dataset.filter, id = 'find-' + key;
      if (options[key] && S.renderKeys[id] !== options[key]) { S.renderKeys[id] = options[key]; el.innerHTML = options[key]; }
      el.value = S.find[key] || '';
      if (el.selectedIndex < 0) { S.find[key] = ''; el.value = ''; }   // that section or course is gone
      el.classList.toggle('is-set', !!S.find[key]);
    });
    $('[data-filter="with"]').hidden = !S.find.course;
  }

  function clearStudentFilters() {
    $('#student-q').value = '';
    S.find = {};
    renderStudentFilters();
  }

  // From anywhere else in the app: the student list with these filters.
  function showStudents(filter) {
    clearStudentFilters();
    S.find = Object.assign({}, filter);
    renderStudentFilters();
    setView('students');
    openDetail(false);
    loadStudents().then(showListed);
  }

  // After filtering, the profile on the right is of somebody in the list.
  function showListed() {
    const row = $('#student-list .row');
    if (row && !S.students.some(s => s.id === S.sid)) selectStudent(row.dataset.sid);
  }

  function showStudentInList(id) {
    if (S.students.some(s => s.id === id)) return;
    clearStudentFilters();
    loadStudents();
  }

  // Student list.
  async function loadStudents() {
    const current = ticket('students');
    let list;
    try {
      list = await api('GET', '/api/students' + queryOf(studentFilter()));
    } catch (e) {
      if (current() && $('#student-list .skeleton')) renderError($('#student-list'), 'the students', loadStudents);
      return;
    }
    if (!current()) return;
    S.students = list;
    renderStudents();
    // the first one on screen: students are grouped by year
    const first = S.find.sort ? list[0] : [1, 2, 3, 4].map(y => list.find(s => s.year === y)).find(Boolean);
    if (!S.sid && first) await selectStudent(first.id);
    else if (!S.sid) showNoStudent(true);
  }

  function renderStudents() {
    const total = S.classes ? S.classes.reduce((n, c) => n + c.students, 0) : S.students.length, narrowed = filterActive();
    $('#student-count').textContent = S.students.length + (narrowed && total !== S.students.length ? '/' + total : '');
    $('#export-list').setAttribute('href', '/api/export/students.csv' + queryOf(studentFilter()));
    $('#btn-clear-students').hidden = !narrowed && !S.find.sort;
    $('#btn-bulk').hidden = !S.students.length;
    if (!S.students.length) {
      render($('#student-list'), narrowed ? '<p class="empty">No student matches. Try fewer filters.</p>' : '<p class="empty">No students yet. Add the first one.</p>');
      return;
    }
    let html = '';
    (S.find.sort ? [0] : [1, 2, 3, 4]).forEach(y => {
      const group = y ? S.students.filter(s => s.year === y) : S.students;
      if (!group.length) return;
      html += (y ? '<div class="group-label">Year ' + y + '</div>' : '') + group.map(s => {
        const share = s.total ? (s.passed / s.total * 100).toFixed(0) : 0;
        return '<button class="row" data-sid="' + esc(s.id) + '" data-key="s-' + esc(s.id) + '" aria-current="' + (s.id === S.sid) + '">' + monogram(s.name) +
          '<span class="body"><span class="line"><span class="title">' + esc(s.name) + '</span>' + (s.waiting ? '<span class="waits">' + s.waiting + ' waiting</span>' : '') + '</span>' +
          '<span class="sub"><span>' + esc(s.id) + '</span><span>' + esc(s.program + (s.section ? ' ' + s.section : '')) + ', ' + s.credits + ' credits</span></span>' +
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
    const program = programOf(p.program);
    const cell = (options, credits, title) => {
      const code = options.find(o => state[o]), c = course(code || (options.length === 1 ? options[0] : '')), st = state[code] || ['', 'not planned'];
      return '<i class="cell ' + st[0] + '" style="flex:' + (credits || .5) + '" title="' + esc(c ? c.code + ' ' + c.title : title) + ', ' + creditText(credits).toLowerCase() + ', ' + st[1] + '"></i>';
    };
    const block = (name, credits, cells) => '<div class="strip-level" style="flex:' + credits + '"><span>' + name + '</span><div class="cells">' + cells + '</div></div>';
    const extra = looseCourses().filter(c => state[c.code]);
    const strip = (program ? program.semesters : []).map(m => block(semesterName(m.semester), m.credits, m.rows.map(r => cell(r.options, r.credits, r.title)).join(''))).join('') +
      (extra.length ? block('Other', Math.max(1, extra.reduce((n, c) => n + c.credits, 0)), extra.map(c => cell([c.code], c.credits, c.title)).join('')) : '');
    render($('#profile-head'),
      '<div class="who">' + monogram(p.name) + '<div><h1>' + esc(p.name) + '</h1><p>' + esc(p.id) + ', year ' + p.year + (p.section ? ', section ' + esc(p.section) : '') + ', ' + semWord(p.semester) + ', ' + p.credits + ' of ' + p.maxCredits + ' credits this term</p>' +
      '<button class="link" data-open-program="' + esc(p.program) + '" data-key="open-program">' + esc(p.programName + ' (' + p.program + ')') + '</button></div>' +
      '<button class="btn btn-sm" data-print data-key="print"><svg width="15" height="15" aria-hidden="true"><use href="#i-print"/></svg>Print plan</button></div>' +
      '<div class="strip" role="img" aria-label="' + g.passed + ' of ' + g.total + ' credits passed, ' + g.current + ' this term, ' + g.planned + ' planned">' + strip + '</div>' +
      '<div class="strip-key"><span><i class="cell is-passed"></i>' + g.passed + ' credits passed</span><span><i class="cell is-now"></i>' + g.current + ' this term</span>' +
      '<span><i class="cell is-planned"></i>' + g.planned + ' planned</span><span><i class="cell"></i>' + g.unplanned + ' not planned</span><span>' +
      g.total + ' in ' + (program ? semesterSpan(program.semesters.map(m => m.semester)) : 'the program') + '</span></div>');
  }

  // Semester planner.
  function termName(t) {
    return t === 1 ? 'Next term' : 'Term ' + t;
  }

  // A course slip. The transition name lets the browser fly it between tray and terms.
  function slip(c, extra, note, control, draggable) {
    const choice = S.profile && choiceName(programOf(S.profile.program), c.code);
    return '<article class="slip ' + dept(c.code) + ' ' + extra + '" data-node="' + esc(c.code) + '" style="view-transition-name:slip-' + esc(c.code) + '"' +
      (draggable ? ' draggable="true" data-drag="' + esc(c.code) + '"' : '') + '><div class="slip-top">' + tag(c.code) + '<span>' + creditText(c.credits) + '</span></div>' +
      '<div class="slip-title">' + esc(c.title) + '</div>' + (choice ? '<div class="slip-choice">Choose one: ' + esc(choice) + '</div>' : '') + '<div class="slip-foot"><span>' + esc(note) + '</span>' + (control || '') + '</div></article>';
  }

  // Only terms of the right semester are offered.
  function moveSelect(p, c, label, from, to, skip, withRemove) {
    let opts = '<option value="">' + label + '</option>';
    for (let t = from; t <= to; t++) if (t !== skip && fitsTerm(p, c, t)) opts += '<option value="' + t + '">' + termName(t) + ', ' + (NUMERALS[termSemester(p, t)] ? 'sem ' + NUMERALS[termSemester(p, t)] : 'extra') + '</option>';
    if (withRemove) opts += '<option value="0">Take out of plan</option>';
    return '<select name="term" data-move="' + esc(c.code) + '" data-key="mv-' + esc(c.code) + '" aria-label="' + label + ' ' + esc(c.code) + '">' + opts + '</select>';
  }

  function column(term, title, semester, credits, max, body, cls) {
    return '<section class="term ' + cls + '"' + (term > 0 ? ' data-term="' + term + '"' : '') + ' aria-label="' + title + ', ' + semesterName(semester) + '">' +
      '<header><div><h2>' + title + '</h2><span>' + credits + ' of ' + max + ' credits</span></div><p>' + semesterName(semester) + '</p>' +
      '<span class="load-bar' + (credits > max ? ' over' : '') + '"><i style="width:' + Math.min(100, credits / max * 100).toFixed(0) +
      '%"></i></span></header><div class="slips">' + body + '</div></section>';
  }

  function dropHint(p, t) {
    const program = programOf(p.program);
    const fits = (program ? program.semesters : []).map(m => m.semester).filter(n => runsIn({ semester: n }, termSemester(p, t)));
    return fits.length ? 'Drop a course of semester ' + fits.map(n => NUMERALS[n]).join(' or ') + ' here.' : 'No course of this program runs here.';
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
    html += column(0, 'This term', p.semester, p.credits, p.maxCredits,
      p.enrolled.map(c => slip(c, '', shortSlot(c))).join('') +
      p.waiting.map(w => slip(w.course, 'locked', 'Waitlist position ' + w.position)).join('') ||
      '<p class="hint">Nothing registered yet.</p>', 'now');
    for (let t = 1; t <= shown; t++) {
      const term = plan.terms[t - 1] || { credits: 0, courses: [] };
      html += column(t, termName(t), termSemester(p, t), term.credits, p.maxCredits,
        term.courses.map(c => slip(c, bad.has(c.code) ? 'bad' : '', shortSlot(c), moveSelect(p, c, 'Move', 1, max, t, true), true)).join('') ||
        '<p class="hint">' + dropHint(p, t) + '</p>', '');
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
    // compulsory courses first, then one group for each choose-one row of the scheme
    const groups = [{ name: '', items: open.filter(u => !u.choice) }];
    open.filter(u => u.choice).forEach(u => {
      const g = groups.find(x => x.name === u.choice && x.semester === u.course.semester);
      if (g) g.items.push(u);
      else groups.push({ name: u.choice, semester: u.course.semester, items: [u] });
    });
    const card = u => slip(u.course, '', 'From ' + termName(u.minTerm).toLowerCase(), moveSelect(p, u.course, 'Add', u.minTerm, max, 0, false), true);
    let tray = '<header><h2>Not planned</h2>' + (open.length ? '<span class="hint">Drag a course into a term, or use its menu. Odd and even semesters alternate, so a course fits every second term, after its prerequisites.</span>' : '') + '</header>';
    groups.filter(g => g.items.length).forEach(g => {
      const grid = '<div class="tray-grid">' + g.items.map(card).join('') + '</div>';
      tray += g.name ? '<section class="tray-choice"><h3>Choose one: ' + esc(g.name) + ' <span class="hint">' + semesterName(g.semester) + '</span></h3>' + fold('tray-' + g.name + g.semester, g.items.length, grid) + '</section>'
        : '<section>' + grid + '</section>';
    });
    if (blocked.length) tray += '<div class="blocked"><h3>Waiting on prerequisites</h3><ul>' + blocked.map(u =>
      '<li title="' + esc(u.course.title) + '" style="view-transition-name:slip-' + esc(u.course.code) + '">' + tag(u.course.code) + ' ' + esc(why(u)) + '</li>').join('') + '</ul></div>';
    // always a drop target, so a planned course can be dragged back out
    if (!pool.length) tray += '<p class="tray-empty">' + (last ? 'Every remaining course has a term. Drop a course here to take it out of the plan.' : 'Nothing left to plan.') + '</p>';
    render($('#pool'), tray);
    setLinks(board, allEdges());

    let summary;
    // a choose-one row counts once, however many options are still open
    const left = plural(new Set(plan.unplanned.map(u => u.choice ? u.choice + u.course.semester : u.course.code)).size, 'course');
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
      const c = course(dragging);
      $$('.term[data-term]', area).forEach(t => t.classList.toggle('no-drop', Number(t.dataset.term) < first || !fitsTerm(S.profile, c, Number(t.dataset.term))));
    });
    area.addEventListener('dragend', e => {
      dragging = null;
      unmark();
      $$('.no-drop', area).forEach(x => x.classList.remove('no-drop'));
      const b = e.target.closest('[data-drag]');
      if (b) b.classList.remove('dragging');
    });
    area.addEventListener('dragover', e => {
      const t = target(e);
      if (!dragging || !t) return;
      e.preventDefault();   // a wrong term still takes the drop, so the server can say what is wrong
      if (t.classList.contains('no-drop')) { unmark(); return; }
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
      : '<p class="hint">Nothing open: the program, clashes or the credit limit rule out the rest.</p>');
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
    // courses this student can use come first
    const p = S.profile, program = p && programOf(p.program), now = p && p.semester;
    const loose = new Set(looseCourses().map(c => c.code));
    list.forEach(c => {
      c.note = program && !rowOf(program, c.code) && !loose.has(c.code) ? 'not in ' + p.program : now && !runsIn(c, now) ? semWord(c.semester) : '';
    });
    S.regOptions = list.filter(c => !c.note).concat(list.filter(c => c.note)).slice(0, 8);
    S.regIndex = S.regOptions.length ? 0 : -1;
    renderOptions();
  }

  function renderOptions() {
    const ul = $('#reg-options');
    ul.innerHTML = S.regOptions.length ? S.regOptions.map((c, i) =>
      '<li role="option" id="opt-' + i + '" data-i="' + i + '" aria-selected="' + (i === S.regIndex) + '">' + tag(c.code) +
      '<span>' + esc(c.title) + '</span><span class="hint">' + (c.note ? esc(c.note) : c.enrolled + '/' + c.capacity + ' seats') + '</span></li>').join('')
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
    let answer, refused;
    try {
      answer = await api('POST', '/api/check', { student, course: code });
    } catch (e) {
      refused = e;
    }
    if (!current() || S.sid !== student) return;   // something else was picked meanwhile
    if (refused) {
      pv.className = 'preview bad';
      pv.textContent = refusal(refused);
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
  function bySemester(list) {
    return semesters().concat(0).map(n => ({ semester: n, courses: list.filter(c => (c.semester || 0) === n) })).filter(g => g.courses.length);
  }

  // The rows of a program as check boxes, one panel or heading for each semester.
  function checklist(program, box, wrap, before) {
    const loose = looseCourses();
    const parts = (program ? program.semesters : []).filter(m => !before || m.semester < before).map(m => wrap(semesterName(m.semester), m.rows.map(r => {
      const boxes = r.options.map(course).filter(Boolean).map(box).join('');
      return r.options.length < 2 ? boxes : '<div class="choose" role="group" aria-label="' + esc(r.title) + ', choose one"><h3>Choose one: ' + esc(r.title) + '</h3>' + fold((before ? 'form-' : 'record-') + program.code + m.semester + r.no, r.options.length, boxes) + '</div>';
    }).join('')));
    if (loose.length) parts.push(wrap('Not in any program', loose.map(box).join('')));
    return parts.join('');
  }

  function renderRecord(p) {
    const done = new Set(p.completed), program = programOf(p.program);
    const taking = new Set(p.enrolled.map(c => c.code));
    const waiting = new Set(p.waiting.map(w => w.course.code));
    const held = new Set([...done, ...taking, ...waiting]);
    render($('#record'), checklist(program, c => {
      const missing = c.prereqs.filter(x => !done.has(x)), rival = rivalOf(program, c.code, held);
      let why = '', off = false;
      if (taking.has(c.code)) { why = 'Being taken this term'; off = true; }
      else if (waiting.has(c.code)) { why = 'On the waitlist'; off = true; }
      else if (!done.has(c.code) && rival) { why = rival + ' already counts here'; off = true; }
      else if (!done.has(c.code) && missing.length) { why = 'Needs ' + missing.join(', '); off = true; }
      return '<label class="check-row' + (off ? ' off' : '') + '"><input type="checkbox" name="passed" data-passed="' + esc(c.code) + '" data-key="r-' + esc(c.code) + '"' +
        (done.has(c.code) ? ' checked' : '') + (off ? ' disabled' : '') + '><span>' + tag(c.code) + esc(c.title) +
        (why ? '<span class="why">' + esc(why) + '</span>' : '') + '</span></label>';
    }, (name, body) => '<div class="panel"><h2>' + name + '</h2>' + body + '</div>'));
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
    const program = programOf($('#sf-program').value);
    $('#sf-semester').textContent = 'In ' + semWord(formSemester()) + ' now. Courses from earlier semesters can be marked as passed.';
    $('#sf-courses').innerHTML = program ? checklist(program, c =>
      '<label class="check-row"><input type="checkbox" name="completed" value="' + esc(c.code) + '"' + (S.picked.has(c.code) ? ' checked' : '') + '><span>' +
      tag(c.code) + esc(c.title) + '</span></label>', (name, body) => '<h3 class="part">' + name + '</h3>' + body, formSemester()) || '<p class="empty">Nothing yet: this student starts in ' + semWord(formSemester()) + '.</p>'
      : '<p class="empty">Choose a program to list its courses.</p>';
    $('#sf-all').disabled = !program || !program.semesters.some(m => m.semester < formSemester());
    $('#sf-none').disabled = !S.picked.size;
    const credits = S.all.filter(c => S.picked.has(c.code)).reduce((n, c) => n + c.credits, 0);
    $('#sf-count').textContent = program ? '(' + plural(S.picked.size, 'course') + ', ' + credits + ' credits)' : '';
  }

  // Ticking a course ticks everything it needs and unticks what it replaces;
  // unticking clears what needs it.
  function pick(code, on) {
    const program = programOf($('#sf-program').value), queue = [[code, on]];
    while (queue.length) {
      const [cur, want] = queue.shift();
      if (want === S.picked.has(cur)) continue;
      if (want) {
        const c = course(cur);
        // a course can clash with its row and with the same course of another semester
        for (let rival; (rival = rivalOf(program, cur, S.picked)); ) pick(rival, false);
        S.picked.add(cur);
        if (c) queue.push(...c.prereqs.map(r => [r, true]));
      } else {
        S.picked.delete(cur);
        queue.push(...S.all.filter(x => x.prereqs.includes(cur)).map(x => [x.code, false]));
      }
    }
  }

  function togglePicked(code, on) {
    pick(code, on);
    const box = $('#sf-courses'), top = box.scrollTop;
    renderStudentPicker();
    box.scrollTop = top;
    const again = box.querySelector('input[value="' + CSS.escape(code) + '"]');
    if (again) again.focus({ preventScroll: true });
  }

  function setFormYear(y) {
    $$('#sf-year button').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.y) === y)));
  }

  function formSemester() {
    return (formYear() - 1) * 2 + (parity() ? 1 : 2);
  }

  // Another program or year has other courses: keep only the ticks that still apply.
  function trimPicked() {
    const program = programOf($('#sf-program').value);
    const usable = new Set(schemeRows(program).filter(r => r.semester < formSemester()).flatMap(r => r.options).concat(looseCourses().map(c => c.code)));
    Array.from(S.picked).forEach(code => { if (!usable.has(code)) pick(code, false); });
    renderStudentPicker();
  }

  // Every row of the earlier semesters, with the first free option of a choice.
  function pickAllRows() {
    const program = programOf($('#sf-program').value);
    schemeRows(program).filter(r => r.semester < formSemester()).forEach(r => {
      if (r.options.some(o => S.picked.has(o))) return;
      const free = r.options.find(o => course(o) && !rivalOf(program, o, S.picked));
      if (free) pick(free, true);
    });
    renderStudentPicker();
  }

  async function openStudentForm() {
    await loadAllCourses();
    $('#student-form').reset();
    $('#sf-error').hidden = true;
    S.picked = new Set();
    $('#sf-program').innerHTML = programOptions('Choose a program');
    setFormYear(1);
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
    const program = $('#sf-program').value;
    if (!program) {
      err.textContent = 'Choose a program.';
      err.hidden = false;
      $('#sf-program').focus();
      return;
    }
    const body = { name, program, year: formYear(), completed: Array.from(S.picked) };
    if (id) body.id = id;
    await submitting('#student-form', async () => {
      const p = await api('POST', '/api/students', body);
      closeDialog($('#student-modal'));
      clearStudentFilters();
      S.sid = p.id;
      clearPick();   // the previous student's pick must not carry over
      setStab('plan');
      showProfile(p);
      setView('students');
      openDetail(true);
      toast('Added ' + p.name + ' as ' + p.id + '.');
      await loadClasses();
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
        errorBox.textContent = refusal(ex);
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
      semester: Number($('#cf-semester').value),
      credits: Number($('#cf-credits').value),
      capacity: Number($('#cf-capacity').value),
      start: Number($('#cf-start').value),
      hours: Number($('#cf-hours').value),
      days: $$('#cf-days button[aria-pressed="true"]').map(b => b.dataset.d).join(''),
      prereqs: $$('#cf-prereqs input:checked').map(x => x.value)
    };
    err.hidden = true;
    const problem = !CODE.test(body.code) ? 'Enter a code of 2 letters, 3 digits and up to 3 letters. The first digit is 1 to 4.' : !body.title ? 'Enter a title.' : !body.days ? 'Pick at least one day.' : '';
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
      S.ctab = 'manage';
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
    if (S.semester) params.push('semester=' + S.semester);
    if (S.program) params.push('program=' + encodeURIComponent(S.program));
    let list;
    try {
      list = await api('GET', '/api/courses' + (params.length ? '?' + params.join('&') : ''));
    } catch (e) {
      if (current() && $('#course-list .skeleton')) renderError($('#course-list'), 'the catalog', loadCourses);
      return;
    }
    if (!current()) return;
    S.courses = list;
    render($('#course-list'), S.courses.length ? S.courses.map(c =>
      '<button class="row" data-code="' + esc(c.code) + '" data-key="c-' + esc(c.code) + '" aria-current="' + (c.code === S.code) + '">' +
      '<span class="body"><span class="line">' + tag(c.code) + '<span class="title">' + esc(c.title) + '</span></span>' +
      '<span class="sub"><span>' + (NUMERALS[c.semester] ? 'Sem ' + NUMERALS[c.semester] + ', ' : '') + (c.credits ? c.credits + ' cr' : 'audit') + (schemeOf(c.code) === '2022' ? ', 2022' : '') + '</span>' + (c.waiting ? '<span class="waits">' + c.waiting + ' waiting</span>' : '') + seatsHtml(c) + '</span></span></button>').join('')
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

  function clearFilters() {
    $('#course-q').value = '';
    S.dept = S.program = S.semester = '';
    $('#dept-filter').value = $('#program-filter').value = '';
    press('#semester-filter', 'semester', '');
  }

  // From anywhere else in the app: show one course, whatever the list was filtered to.
  function openCourse(code) {
    clearFilters();
    S.code = code;
    setView('catalog');
    openDetail(true);
  }

  function showProgramCourses(code) {
    clearFilters();
    S.program = code;
    $('#program-filter').value = code;
    setView('catalog');
    openDetail(false);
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
      [d] = await Promise.all([api('GET', '/api/courses/' + encodeURIComponent(code)), loadSyllabus()]);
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
      '<th>Student</th><th>ID</th><th>Class</th></tr></thead><tbody>' + list.map(p =>
      '<tr>' + (wait ? '<td>' + p.position + '</td>' : '') + '<td><button class="link" data-open-student="' + esc(p.id) + '">' +
      esc(p.name) + '</button></td><td>' + esc(p.id) + '</td><td>' + esc(className(p.program, p.year, p.section)) + '</td></tr>').join('') + '</tbody></table></div>'
      : '<p class="hint">' + (wait ? 'Nobody is waiting.' : 'No one has enrolled yet.') + '</p>';
    const tab = (name, label) => '<button role="tab" id="ctab-' + name + '" data-ctab="' + name + '" data-key="ctab-' + name + '" aria-controls="cpanel-' + name +
      '" aria-selected="' + (S.ctab === name) + '" tabindex="' + (S.ctab === name ? 0 : -1) + '">' + label + '</button>';
    const panel = (name, body) => '<div class="stab" id="cpanel-' + name + '" role="tabpanel" aria-labelledby="ctab-' + name + '"' + (S.ctab === name ? '' : ' hidden') + '>' + body + '</div>';
    render($('#course-detail'),
      '<div class="detail-head"><div>' + tag(c.code) + '<h1>' + esc((syllabusOf(c.code) || c).title) + '</h1></div>' + badge(schemeOf(c.code)) + '</div>' +
      '<dl class="facts"><div><dt>Runs in</dt><dd>' + semesterName(c.semester) + '</dd></div><div><dt>Credits</dt><dd>' + (c.credits || '0, audit') + '</dd></div><div><dt>Meets</dt><dd>' + esc(slot(c)) +
      '</dd></div><div><dt>Seats taken</dt><dd>' + c.enrolled + ' of ' + c.capacity + '</dd></div><div><dt>Waitlisted</dt><dd>' + c.waiting + '</dd></div></dl>' +
      '<p class="in-programs"><span>Programs</span>' + ((d.programs || []).map(x => '<button class="chip" data-open-program="' + esc(x) + '" data-key="in-' + esc(x) + '" title="' + esc((programOf(x) || { name: '' }).name) + '">' + esc(x) + '</button>').join('') ||
        'In no program, so every student can take it.') + '</p>' +
      '<div class="subtabs" role="tablist" aria-label="Course">' + tab('syllabus', 'Syllabus') + tab('manage', 'Seats and prerequisites') + '</div>' +
      panel('syllabus', syllabusHtml(c)) +
      panel('manage', '<div class="cap-edit"><label class="field-inline" for="cap-input">Seats <input id="cap-input" type="number" min="' + Math.max(1, c.enrolled) +
      '" max="300" value="' + c.capacity + '"></label><button class="btn" id="cap-save" data-needs-server>Save seats</button></div>' +
      '<div class="on-board chain" id="chain"><div class="board-inner"><svg class="links" aria-hidden="true"></svg>' +
      '<section class="chain-col"><h2>Requires</h2><div>' + (c.prereqs.map(x => '<div class="chain-item">' + nodeHtml(look(x)) +
        '<button class="x" data-unreq="' + esc(x) + '" data-needs-server aria-label="Remove ' + esc(x) + ' as a prerequisite" title="Remove prerequisite">&times;</button></div>').join('') ||
        '<p class="hint">No prerequisites.</p>') + '</div></section>' +
      '<section class="chain-col"><h2>This course</h2><div>' + nodeHtml(c) + '</div></section>' +
      '<section class="chain-col"><h2>Opens</h2><div>' + (d.unlocks.map(x => nodeHtml(look(x))).join('') || '<p class="hint">No course lists this one.</p>') + '</div></section></div></div>' +
      '<div class="req-edit"><div class="cap-edit"><select id="req-add" aria-label="Course to require">' + options +
      '</select><button class="btn" id="req-add-btn" data-needs-server>Add prerequisite</button></div>' +
      '<p class="hint">Links are this project\u2019s reading of the syllabus; the college\u2019s books state no prerequisites. All needed first: ' + (d.allPrereqs.length ? esc(d.allPrereqs.join(', ')) : 'none') + '</p></div>' +
      '<div class="two"><section class="panel"><div class="panel-title"><h2>Enrolled</h2><span class="hint">' + plural(d.roster.length, 'student') + '</span></div>' +
      people(d.roster, false) + '<div class="panel-links"><button class="link" data-bulk-course="' + esc(c.code) + '" data-key="bulk" data-needs-server>Register students together</button>' +
      (d.roster.length ? '<a class="link" href="/api/export/students.csv?with=enrolled&amp;sort=name&amp;course=' + encodeURIComponent(c.code) + '" download data-needs-server>Export class list</a>' : '') + '</div></section><section class="panel"><div class="panel-title"><h2>Waitlist</h2><span class="hint">Higher year first, then earlier request</span></div>' +
      people(d.waitlist, true) + '</section></div>'));
    setLinks($('#chain'), c.prereqs.map(x => [x, c.code]).concat(d.unlocks.map(x => [c.code, x])));
  }

  // The book's entry for a course. Its title is the full one: the catalog allows 63 characters.
  function syllabusOf(code) {
    const file = S.syllabus;
    return file && Object.prototype.hasOwnProperty.call(file.courses, code) ? file.courses[code] : null;
  }

  // What the scheme book says about a course.
  function syllabusHtml(c) {
    const file = S.syllabus, s = syllabusOf(c.code);
    if (!s) {
      return '<div class="panel empty">' + (file ? 'The scheme books have no entry for ' + esc(c.code) + '. Courses added in this app have no syllabus.'
        : '<p>The syllabus could not be loaded.</p><button type="button" class="btn btn-sm" data-retry-syllabus>Try again</button>') + '</div>';
    }
    const fact = (name, value) => value ? '<div><dt>' + name + '</dt><dd>' + esc(value) + '</dd></div>' : '';
    const has = v => v && !/^[*\-\s]*$/.test(v) ? v : '';
    const marks = v => has(v) && v + ' marks' + (v.includes('+') ? ', theory + lab' : '');
    const list = (name, items, kind) => items && items.length ? '<section><h2>' + name + '</h2><' + kind + '>' + items.map(x => '<li>' + esc(x) + '</li>').join('') + '</' + kind + '></section>' : '';
    const src = file.sources && file.sources[s.source], ltp = (s.ltp || c.ltp || []).join('-'), table = c.ltp && c.ltp.some(Boolean) ? c.ltp.join('-') : '';
    const also = (s.alsoIn || []).map(k => file.sources && file.sources[k]).filter(Boolean);
    return '<article class="panel syllabus"><dl class="syl-facts">' + fact('Category', s.category) + fact('Stream', s.stream) + fact('Type', s.type) +
      fact('L-T-P', ltp + (table && table !== ltp ? ' (' + table + ' in the scheme table)' : '')) + fact('Hours', has(s.hours)) + fact('CIE', marks(s.cie)) + fact('SEE', marks(s.see)) + fact('SEE duration', has(s.seeHours) && s.seeHours + (s.seeHours === '1' ? ' hour' : ' hours')) + '</dl>' +
      (s.note ? '<p class="hint">' + esc(s.note) + '</p>' : '') +
      ((s.units || []).length ? '<section><h2>Units</h2>' + s.units.map(u => '<div class="unit"><h3>' + esc(u.name) + (has(u.hours) ? ' <span class="hint">' + esc(/^\d+$/.test(u.hours) ? Number(u.hours) + ' hours' : u.hours) + '</span>' : '') +
        '</h3>' + (u.text ? '<p>' + esc(u.text) + '</p>' : '') + '</div>').join('') + '</section>' : '') +
      list('Lab experiments', s.lab, 'ol') + list('Course outcomes', s.outcomes, 'ol') + list('Reference books', s.books, 'ol') +
      '<div class="hint syl-source">' + (src ? '<p>From ' + bookName(src) + (s.page ? ', page ' + esc(s.page) : '') + '. ' + bookLink(src, s.pdfPage) + '</p>' : '') +
      (also.length ? '<p>Also printed in: ' + also.map(bookName).join('; ') + '.</p>' : '') + '</div></article>';
  }

  function showCourseTab(name) {
    S.ctab = name;
    $$('[data-ctab]').forEach(b => {
      b.setAttribute('aria-selected', String(b.dataset.ctab === name));
      b.tabIndex = b.dataset.ctab === name ? 0 : -1;
      $('#cpanel-' + b.dataset.ctab).hidden = b.dataset.ctab !== name;
    });
    if (name === 'manage') { drawLinks($('#chain')); chalk($('#course-detail'), 0); }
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

  // Curriculum: the linked courses, one column per topological level, then the
  // courses without links by semester. Each column is ordered by the average
  // position of its neighbours (barycentre sweeps), which untangles the lines.
  async function loadGraph() {
    try { S.graph = await api('GET', '/api/graph'); } catch (e) { if (!S.graph) renderError($('#graph'), 'the curriculum', loadGraph); return; }
    $('#btn-undo').disabled = !S.graph.canUndo;
    renderGraph();
  }

  function graphEdges() {
    return S.graph.edges.map(([a, b]) => [S.graph.courses[a].code, S.graph.courses[b].code]);
  }

  // One program: a column for each semester. Courses with links come first; a
  // choose-one row shows its linked options and folds the rest.
  function programMap(program, edges, linked) {
    const pos = {}, inMap = {};
    S.graph.courses.forEach(c => { inMap[c.code] = c; });
    const cols = program.semesters.map(m => ({ m, codes: m.rows.flatMap(r => r.options).filter(o => linked.has(o) && inMap[o]) }));
    const place = col => col.codes.forEach((o, i) => { pos[o] = (i + 0.5) / col.codes.length; });
    cols.forEach(place);
    for (let k = 0; k < 8; k++) {
      (k % 2 ? cols.slice().reverse() : cols).forEach(col => {
        const want = {};
        col.codes.forEach(o => {
          const near = edges.filter(e => e.includes(o)).map(e => pos[e[0] === o ? e[1] : e[0]]);
          want[o] = near.reduce((x, y) => x + y, 0) / near.length;
        });
        col.codes.sort((a, b) => want[a] - want[b]);
        place(col);
      });
    }
    return '<div class="board-inner by-semester"><svg class="links" aria-hidden="true"></svg>' + cols.map(col => {
      const rest = S.linkedOnly && linked.size ? '' : col.m.rows.map(r => {
        const free = r.options.filter(o => !linked.has(o) && inMap[o]);
        const nodes = free.map(o => nodeHtml(inMap[o])).join('');
        return r.options.length < 2 || !free.length ? nodes : '<details class="map-choice" data-fold="map-' + esc(program.code + col.m.semester + r.no) + '"' +
          (S.folds.has('map-' + program.code + col.m.semester + r.no) ? ' open' : '') + '><summary><b>Choose one: ' + esc(r.title) + '</b><span>' + plural(free.length, 'option') + (free.length < r.options.length ? ' without links' : '') + '</span></summary><div>' + nodes + '</div></details>';
      }).join('');
      return '<section class="level"><h2>' + semesterName(col.m.semester) + '</h2>' + (col.codes.length ? '<div class="linked">' + col.codes.map(o => nodeHtml(inMap[o], true)).join('') + '</div>' : '') + (rest ? '<div class="unlinked">' + rest + '</div>' : '') + '</section>';
    }).join('') + '</div>';
  }

  function renderGraph() {
    const program = programOf(S.graphProgram), pos = {}, levels = [];
    const shown = S.graph.courses.filter(c => !program || rowOf(program, c.code));
    const codes = new Set(shown.map(c => c.code));
    const edges = graphEdges().filter(e => codes.has(e[0]) && codes.has(e[1])), linked = new Set(edges.flat());
    const single = shown.filter(c => !linked.has(c.code)).sort((a, b) => a.code.localeCompare(b.code));
    shown.filter(c => linked.has(c.code)).forEach(c => { (levels[c.level - 1] = levels[c.level - 1] || []).push(c); });
    const place = col => col.forEach((c, i) => { pos[c.code] = (i + 0.5) / col.length; });
    for (let i = levels.length - 1; i >= 0; i--) if (!levels[i]) levels.splice(i, 1);   // a filter can empty a level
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
    const toggle = $('#btn-singles');
    toggle.setAttribute('aria-pressed', String(!S.linkedOnly));
    toggle.textContent = (S.linkedOnly ? 'Show ' : 'Hide ') + plural(single.length, 'course') + ' without links';
    toggle.disabled = !single.length || !linked.size;
    if (!linked.size) toggle.textContent = 'No links between these courses';
    if (program) {
      render($('#graph'), programMap(program, edges, linked));
      setLinks($('#graph'), edges);
      return;
    }
    render($('#graph'), (levels.length ? '<div class="board-inner"><svg class="links" aria-hidden="true"></svg>' + levels.map((col, i) =>
      '<section class="level"><h2>' + (i ? 'Level ' + (i + 1) : 'Level 1, needed first') + '</h2><div>' + col.map(c => nodeHtml(c, true)).join('') + '</div></section>').join('') + '</div>'
      : '<p class="hint no-links">No prerequisites between these courses.</p>') +
      (S.linkedOnly || !single.length ? '' : '<div class="singles">' + bySemester(single).map(g =>
        '<section><h2>' + semesterName(g.semester) + ' <span class="hint">no prerequisites</span></h2><div>' + g.courses.map(c => nodeHtml(c)).join('') + '</div></section>').join('') + '</div>'));
    setLinks($('#graph'), edges);
  }

  function enterGraph() {
    $$('#graph .level, #graph .singles section').forEach((level, i) => Motion.rise($$('h2, .node', level), { delay: i * 90, step: 28 }));
    Motion.draw($$('#graph .links path'), { delay: 260, step: 16 });
  }

  function graphNote(code) {
    const c = code && S.graph.courses.find(x => x.code === code);
    if (!c) { $('#graph-tip').textContent = 'Select a course to edit its prerequisites. Point at one to follow its chain.'; return; }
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
      { name: 'AVL tree', color: 'var(--c-computing)', pts: pts('avlHeight') },
      { name: 'Plain BST', color: 'var(--c-science)', pts: pts('bstHeight') }
    ], xs, 'levels');
    lineChart($('#chart-time'), [
      { name: 'AVL tree', color: 'var(--c-computing)', pts: pts('avlMs') },
      { name: 'Plain BST', color: 'var(--c-science)', pts: pts('bstMs') },
      { name: 'Trie search', color: 'var(--c-humanities)', pts: pts('trieMs') },
      { name: 'Scan titles', color: 'var(--c-maths)', pts: pts('scanMs') }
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

  // Sections: a class is one branch and year, and has its own A, B, C.
  async function loadClasses() {
    try {
      const r = await api('GET', '/api/sections');
      S.classes = r.classes;
      S.secUndo = r.canUndo;
    } catch (e) { /* the banner says that the server is away */ }
  }

  function sectionScope() {
    const f = {};
    if ($('#sec-program').value) f.program = $('#sec-program').value;
    if ($('#sec-year').value) f.year = $('#sec-year').value;
    return f;
  }

  function inScope(c) {
    const f = sectionScope();
    return (!f.program || c.program === f.program) && (!f.year || String(c.year) === f.year);
  }

  async function openSections() {
    const el = $('#sec-program'), html = programOptions('All branches');
    if (!S.classes) await loadClasses();
    if (S.renderKeys['sec-program'] !== html) {
      const before = el.value, fresh = !S.renderKeys['sec-program'];
      S.renderKeys['sec-program'] = html;
      el.innerHTML = html;
      el.value = before;
      if (fresh && S.classes && S.classes.length) {   // start with the largest class
        const c = S.classes.reduce((a, b) => b.students > a.students ? b : a);
        el.value = c.program;
        $('#sec-year').value = c.year;
      }
    }
    await loadSections();
  }

  async function loadSections() {
    const current = ticket('sections');
    let list;
    try {
      list = await api('GET', '/api/students' + queryOf(Object.assign({ sort: 'name' }, sectionScope())));
    } catch (e) {
      if (current() && $('#section-list .skeleton')) renderError($('#section-list'), 'the sections', loadSections);
      return;
    }
    if (!current() || !S.classes) return;
    S.secStudents = list;
    renderSections();
  }

  function sectionGroups() {
    return S.classes.filter(inScope).map(c => {
      const people = S.secStudents.filter(s => s.program === c.program && s.year === c.year);
      const names = Array.from(new Set(people.map(s => s.section))).sort((a, b) => !a - !b || (a < b ? -1 : 1));
      return { c, sections: names.map(name => ({ name, people: people.filter(s => s.section === name) })) };
    }).filter(g => g.sections.length);
  }

  function renderSections() {
    const total = S.classes.reduce((n, c) => n + c.students, 0), loose = S.classes.reduce((n, c) => n + c.unassigned, 0);
    $('#sec-lead').textContent = !total ? 'There are no students yet.' : loose === total ? 'None of the ' + total + ' students is in a section yet.' : loose ? (total - loose) + ' of ' + total + ' students are in a section.' : 'All ' + total + ' students are in a section.';
    $('#btn-sec-undo').disabled = !S.secUndo || S.online === false;
    $('#sec-export').setAttribute('href', '/api/export/sections.csv' + queryOf(sectionScope()));
    const card = (g, x) => {
      const filter = { program: g.c.program, year: String(g.c.year), section: x.name || 'none' }, last = g.sections.reduce((m, y) => y.name > m ? y.name : m, '');
      const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.slice(0, Math.min(26, last ? last.charCodeAt(0) - 63 : 1)).split('');
      const data = esc(JSON.stringify(filter));
      return '<section class="panel sec-card' + (x.name ? '' : ' sec-none') + '"><div class="panel-title"><h3>' + (x.name ? 'Section ' + x.name : 'No section') + '</h3><span class="hint">' + plural(x.people.length, 'student') + '</span></div>' +
        '<ol>' + x.people.map(s => '<li><button class="link" data-open-student="' + esc(s.id) + '">' + esc(s.name) + '</button><span class="hint">' + esc(s.id) + '</span>' +
          '<select data-move="' + esc(s.id) + '" data-key="move-' + esc(s.id) + '" data-needs-server aria-label="Section of ' + esc(s.name) + '"><option value="">None</option>' +
          letters.map(l => '<option' + (l === x.name ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></li>').join('') + '</ol>' +
        '<div class="panel-links"><button class="link" data-show="' + data + '">Open list</button><button class="link" data-bulk="' + data + '" data-needs-server>Register for a course</button></div></section>';
    };
    render($('#section-list'), sectionGroups().map(g => '<section class="sec-class"><h2>' + esc((programOf(g.c.program) || { name: '' }).name + (g.c.program ? ' (' + g.c.program + ')' : 'Students')) + ', year ' + g.c.year +
      ' <span class="count">' + plural(g.c.students, 'student') + '</span></h2><div class="sec-cards">' + g.sections.map(x => card(g, x)).join('') + '</div></section>').join('') ||
      '<p class="panel empty">No students in this branch and year. Add or import some first.</p>');
    previewSections();
  }

  function sectionMethod() {
    return $('#sec-method [aria-pressed="true"]').dataset.method;
  }

  function previewSections() {
    const by = $('#sec-by').value, n = Number($('#sec-count').value), method = sectionMethod(), groups = (S.classes || []).filter(inScope);
    $('#sec-count-label').textContent = by === 'size' ? 'At most' : 'Sections';
    $('#sec-count').max = by === 'size' ? 1000 : 26;
    $('#sec-draw-field').hidden = method !== 'random';
    $('#sec-hint').textContent = {
      alphabetical: 'The first names go to section A, the next to B, and so on.',
      random: 'Every student is equally likely to land in any section. Enter the number of an earlier draw to repeat it.',
      balanced: 'Each section gets a similar mix of students with many and few credits passed.'
    }[method];
    $('#sec-error').hidden = true;
    let text = '';
    if (!groups.length) text = 'There are no students in this branch and year.';
    else if (!Number.isInteger(n) || n < 1) text = 'Enter a whole number of 1 or more.';
    else if (groups.length > 1) text = groups.length + ' classes are divided separately, each into ' + (by === 'size' ? 'sections of at most ' + n : 'up to ' + plural(n, 'section')) + '.';
    else {
      const all = groups[0].students, k = by === 'size' ? Math.ceil(all / n) : n, small = Math.floor(all / k);
      text = k > all ? 'There are only ' + plural(all, 'student') + ', too few for ' + k + ' sections.'
        : plural(all, 'student') + ' make ' + plural(k, 'section') + ' of ' + (all % k ? small + ' or ' + (small + 1) : small) + '.';
      if (groups[0].sections.length) text += ' This replaces the current ' + plural(groups[0].sections.length, 'section') + '.';
    }
    $('#sec-preview').textContent = text;
  }

  function changeSections(body, done) {
    return once('sections', async () => {
      try {
        const r = await api('POST', '/api/sections', body);
        S.classes = r.classes;
        S.secUndo = r.canUndo;
        toast(typeof done === 'function' ? done(r) : done);
      } catch (e) {
        if (body.action === 'make') { $('#sec-error').textContent = refusal(e); $('#sec-error').hidden = false; } else failed(e);
        return;
      }
      await refreshAll();
      if (body.action === 'make') Motion.rise($$('#section-list .sec-card'), { y: 12, step: 30 });
    });
  }

  function makeSections(e) {
    e.preventDefault();
    const n = Number($('#sec-count').value), f = sectionScope(), method = sectionMethod(), draw = $('#sec-draw').value.trim();
    const body = { action: 'make', method, program: f.program || '', year: Number(f.year || 0), [$('#sec-by').value]: n };
    if (method === 'random' && draw) body.draw = Number(draw);
    changeSections(body, r => {
      const made = r.classes.filter(inScope).reduce((k, c) => k + c.sections.length, 0);
      return plural(made, 'section') + ' made' + (r.divided > 1 ? ' in ' + r.divided + ' classes' : '') + (r.draw ? '. Draw number ' + r.draw + '.' : '.');
    });
  }

  async function moveStudent(id, section) {
    try {
      await api('POST', '/api/students/' + encodeURIComponent(id) + '/section', { section });
      await refreshAll();
    } catch (e) {
      failed(e);
      delete S.renderKeys['section-list'];   // the menu shows a section the student is not in
      renderSections();
    }
  }

  // One sheet per section, with empty columns to mark attendance by hand.
  function attendanceSheets() {
    const groups = sectionGroups(), blank = '<td></td>'.repeat(8);
    if (!groups.length) return '<h1>CourseFlow</h1><p>No students in this branch and year.</p>';
    return groups.map(g => g.sections.map(x => '<section class="sheet"><h1>' + esc((programOf(g.c.program) || { name: '' }).name) + ', year ' + g.c.year + (x.name ? ', section ' + x.name : ', no section') + '</h1><p>' +
      plural(x.people.length, 'student') + '. Subject: ____________________ Month: ____________</p><table class="attendance"><thead><tr><th>No.</th><th>ID</th><th>Name</th>' + blank.replace(/td/g, 'th') + '</tr></thead><tbody>' +
      x.people.map((s, i) => '<tr><td>' + (i + 1) + '</td><td>' + esc(s.id) + '</td><td>' + esc(s.name) + '</td>' + blank + '</tr>').join('') + '</tbody></table></section>').join('')).join('');
  }

  function bindSections() {
    $('#section-form').addEventListener('submit', makeSections);
    ['#sec-program', '#sec-year'].forEach(id => $(id).addEventListener('change', loadSections));
    $('#sec-by').addEventListener('change', previewSections);
    $('#sec-count').addEventListener('input', previewSections);
    $('#sec-method').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b) { press('#sec-method', 'method', b.dataset.method); previewSections(); }
    });
    $('#btn-sec-clear').onclick = () => {
      const f = sectionScope();
      changeSections({ action: 'clear', program: f.program || '', year: Number(f.year || 0) }, 'Sections cleared. Undo brings them back.');
    };
    $('#btn-sec-undo').onclick = () => changeSections({ action: 'undo' }, 'Last change to the sections undone.');
    $('#btn-sec-print').onclick = () => window.print();
    $('#section-list').addEventListener('change', e => { if (e.target.dataset.move) moveStudent(e.target.dataset.move, e.target.value); });
    $('#bulk-form').addEventListener('submit', submitBulk);
    $('#bk-course').addEventListener('change', previewBulk);
    $('#import-form').addEventListener('submit', submitImport);
    $('#im-text').addEventListener('input', debounce(previewImport, 300));
    $('#im-file').addEventListener('change', readImport);
    $('#ex-filtered').addEventListener('change', scopeExports);
  }

  // The files about students can be limited to the list on screen.
  function scopeExports() {
    const query = $('#ex-filtered').checked ? queryOf(studentFilter()) : '';
    $$('#export-modal a').forEach(a => {
      const path = a.getAttribute('href').split('?')[0];
      a.setAttribute('href', path + (/(students|sections|registrations)\.csv$/.test(path) ? query : ''));
    });
  }

  // Register a list of students for one course. The server is asked first
  // what would happen, so the button can say how many it will register.
  function openBulk(filter, course) {
    const f = Object.assign({}, filter);
    delete f.sort;
    S.bulk = { filter: f, byCourse: !!course };
    $('#bk-error').hidden = true;
    $('#bk-course').innerHTML = courseOptions('Choose a course', f.program);
    $('#bk-course').value = course || '';
    openDialog($('#bulk-modal'), $('#bk-course'));
    previewBulk();
  }

  function bulkBody(dryRun) {
    const course = $('#bk-course').value;
    return { course, dryRun, filter: S.bulk.byCourse ? { course, with: 'eligible' } : S.bulk.filter };
  }

  function bulkOutcome(r) {
    const why = r.reasons.map(x => '<li>' + plural(x.students, 'student') + ': ' + esc(x.message) + '</li>').join('');
    const gets = [r.enrolled && '<b>' + plural(r.enrolled, 'student') + '</b> will get a seat', r.waitlisted && '<b>' + plural(r.waitlisted, 'student') + '</b> will join the waitlist'].filter(Boolean);
    return (gets.length ? '<p>' + gets.join(' and ') + '.</p>'
      : '<p>' + (r.matched ? 'None of these students can register.' : 'No student can register for this course now.') + '</p>') + (why ? '<ul>' + why + '</ul>' : '');
  }

  async function previewBulk() {
    const current = ticket('bulk'), box = $('#bk-preview'), go = $('#bulk-form [type=submit]'), course = $('#bk-course').value;
    $('#bk-who').textContent = S.bulk.byCourse ? 'Every student who can take the course now.' : 'For ' + describeFilter(S.bulk.filter) + '.';
    go.disabled = true;
    go.textContent = 'Register';
    box.className = 'preview';
    if (!course) { box.textContent = 'Choose a course to see what would happen.'; return; }
    try {
      const r = await api('POST', '/api/register-all', bulkBody(true));
      if (!current()) return;
      const n = r.enrolled + r.waitlisted;
      box.innerHTML = bulkOutcome(r);
      box.className = 'preview ' + (!n ? 'bad' : r.waitlisted ? 'wait' : 'ok');
      go.disabled = !n;
      if (n) go.textContent = 'Register ' + plural(n, 'student');
    } catch (e) {
      if (current()) { box.textContent = refusal(e); box.className = 'preview bad'; }
    }
  }

  async function submitBulk(e) {
    e.preventDefault();
    if ($('#bulk-form [type=submit]').disabled) return;
    const body = bulkBody(false);
    $('#bk-error').hidden = true;
    await submitting('#bulk-form', async () => {
      const r = await api('POST', '/api/register-all', body);
      closeDialog($('#bulk-modal'));
      toast(body.course + ': ' + [r.enrolled && r.enrolled + ' enrolled', r.waitlisted && r.waitlisted + ' waitlisted', r.refused && r.refused + ' could not register'].filter(Boolean).join(', ') + '.');
      await refreshAll();
    }, $('#bk-error'));
  }

  // Import: the text box holds what will be sent, so a row can be corrected in place.
  function openImport() {
    const codes = S.programs.map(p => p.code);
    $('#im-template').href = 'data:text/csv;charset=utf-8,' + encodeURIComponent('id,name,program,year,section,passed\r\n,Asha Rao,' + (codes[0] || '') + ',1,A,\r\n,Dev Shah,' + (codes[1] || codes[0] || '') + ',1,B,\r\n');
    $('#im-file').value = $('#im-text').value = '';
    $('#im-error').hidden = true;
    openDialog($('#import-modal'), $('#im-file'));
    previewImport();
  }

  async function readImport() {
    const file = $('#im-file').files[0];
    if (!file) return;
    const text = await file.text();
    if (text.includes('\0')) {
      $('#im-text').value = '';
      await previewImport();
      $('#im-preview').textContent = 'This is not a text file. In Excel or Google Sheets, save the sheet as CSV first.';
      $('#im-preview').className = 'preview bad';
      return;
    }
    $('#im-text').value = text;
    previewImport();
  }

  async function previewImport() {
    const current = ticket('import'), box = $('#im-preview'), go = $('#import-form [type=submit]'), csv = $('#im-text').value;
    go.disabled = true;
    go.textContent = 'Import';
    box.className = 'preview';
    if (!csv.trim()) { box.textContent = 'Nothing to import yet.'; return; }
    if (new Blob([JSON.stringify({ csv, dryRun: true })]).size > 65536) {
      box.textContent = 'This is more than one import can take (64 KB). Split it into smaller files.';
      box.className = 'preview bad';
      return;
    }
    try {
      const r = await api('POST', '/api/import', { csv, dryRun: true });
      if (!current()) return;
      box.innerHTML = '<p><b>' + plural(r.added, 'student') + '</b> ready to import' + (r.failed ? '. <b>' + plural(r.failed, 'row') + '</b> will be skipped:' : '.') + '</p>' + (r.failed ? '<ul>' + r.errors.map(x =>
        '<li>Line ' + x.line + (x.name ? ', ' + esc(x.name) : '') + ': ' + esc(x.message) + '</li>').join('') + (r.failed > r.errors.length ? '<li>and ' + (r.failed - r.errors.length) + ' more</li>' : '') + '</ul>' : '');
      box.className = 'preview ' + (!r.added ? 'bad' : r.failed ? 'wait' : 'ok');
      go.disabled = !r.added;
      if (r.added) go.textContent = 'Import ' + plural(r.added, 'student');
    } catch (e) {
      if (current()) { box.textContent = refusal(e); box.className = 'preview bad'; }
    }
  }

  async function submitImport(e) {
    e.preventDefault();
    if ($('#import-form [type=submit]').disabled) return;
    $('#im-error').hidden = true;
    await submitting('#import-form', async () => {
      const r = await api('POST', '/api/import', { csv: $('#im-text').value });
      closeDialog($('#import-modal'));
      toast(plural(r.added, 'student') + ' imported' + (r.failed ? '; ' + plural(r.failed, 'row') + ' skipped.' : '.'));
      await refreshAll();
    }, $('#im-error'));
  }

  // Shared.
  async function refreshAll() {
    await Promise.all([loadAllCourses(), loadClasses()]);
    renderStudentFilters();
    const jobs = [loadStudents(), loadLog(), loadGraph(), loadSummary()];
    if (S.sid) jobs.push(loadProfile());
    if (S.view === 'overview') jobs.push(loadOverview());
    if (S.view === 'catalog') jobs.push(loadCourses(), loadCourse());
    if (S.view === 'sections') jobs.push(loadSections());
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
    if (view === 'programs') {
      loadSyllabus().then(renderSource);
      renderPrograms();
      enterProgram();
    }
    if (view === 'students') {
      drawLinks($('#board'));
      Motion.rise($$('#student-list .row'), { x: -10, y: 0, step: 20 });
      if (S.profile) enterProfile();
      else loadStudents();
    }
    if (view === 'sections') openSections().then(() => { if (S.view === 'sections') Motion.rise($$('#section-list .sec-card'), { y: 12, step: 30 }); });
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
    const some = filterActive() && S.students.length;
    $('#ex-filtered-row').hidden = !some;
    $('#ex-filtered').checked = false;
    if (some) $('#ex-filtered-text').innerHTML = 'Only the ' + plural(S.students.length, 'student') + ' in the current filter<span class="why">' + esc(describeFilter(studentFilter())) + '</span>';
    scopeExports();
    openDialog($('#export-modal'));
  }

  // A plain page for paper: the dark board does not print well.
  function fillPrintSheet() {
    const sheet = $('#print-sheet'), p = S.sid && S.profile;
    if (S.view === 'sections' && !S.printPlan) { sheet.innerHTML = attendanceSheets(); return; }
    if (!p) { sheet.innerHTML = '<h1>CourseFlow</h1><p>Pick a student to print their semester plan.</p>'; return; }
    const credits = list => list.reduce((n, c) => n + c.credits, 0);
    const part = (title, list) => !list.length ? '' : '<h2>' + title + ', ' + credits(list) + ' credits</h2><table><thead><tr><th>Code</th><th>Course</th><th>Meets</th><th>Credits</th></tr></thead><tbody>' +
      list.map(c => '<tr><td>' + esc(c.code) + '</td><td>' + esc(c.title) + '</td><td>' + esc(slot(c)) + '</td><td>' + c.credits + '</td></tr>').join('') + '</tbody></table>';
    const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    sheet.innerHTML = '<h1>Semester plan: ' + esc(p.name) + '</h1><p>' + esc(p.id) + ', ' + esc(p.programName) + ', year ' + p.year + '. ' + p.progress.passed + ' of ' +
      p.progress.total + ' credits passed. Printed ' + today + '.</p>' +
      part('This term', p.enrolled) + part('Waitlisted', p.waiting.map(w => w.course)) +
      p.plan.terms.map((t, i) => part(termName(i + 1) + ' (' + semWord(termSemester(p, i + 1)) + ')', t.courses)).join('') +
      part('Not planned yet', p.plan.unplanned.filter(u => !u.choice).map(u => u.course)) +
      openChoices(p) +
      (p.completed.length ? '<h2>Already passed</h2><p>' + esc(p.completed.join(', ')) + '</p>' : '');
  }

  // Undecided rows are one line each on paper, not one for every option.
  function openChoices(p) {
    const rows = {};
    p.plan.unplanned.filter(u => u.choice).forEach(u => {
      const name = u.choice + ' (' + semWord(u.course.semester) + ')';
      (rows[name] = rows[name] || []).push(u.course.code);
    });
    const names = Object.keys(rows);
    return names.length ? '<h2>Still to choose</h2>' + names.map(n => '<p>' + esc(n) + ': one of ' + esc(rows[n].join(', ')) + '</p>').join('') : '';
  }

  function printPlan() {
    if ($('#export-modal').open) closeDialog($('#export-modal'));
    S.printPlan = true;   // the plan was asked for, also when it is printed from the Sections view
    fillPrintSheet();
    window.print();
    S.printPlan = false;
  }

  async function resetAll() {
    if (!await confirmAction('Reset all data?', 'Added students and courses, registrations and plans are discarded, and the catalog file is loaded again.', 'Reset')) return;
    try {
      await api('POST', '/api/reset');
      S.sid = null;
      S.profile = null;
      S.code = null;
      clearStudentFilters();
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
    else if (k === 'i') openImport();
    else if (k === 'f') { if (S.view !== 'students') setView('students'); openDetail(false); $('#student-filters select').focus(); }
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
      else if (S.view === 'programs') stepList('#program-list .row', 'program', dir, selectProgram);
      else if (S.view === 'catalog') stepList('#course-list .row', 'code', dir, selectCourse);
    }
    else if (k === 'u') { if (S.view === 'graph' && S.graph && S.graph.canUndo) undo(); else if (S.view === 'sections' && S.secUndo) changeSections({ action: 'undo' }, 'Last change to the sections undone.'); }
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
    $('#student-filters').addEventListener('change', e => {
      S.find[e.target.dataset.filter] = e.target.value;
      renderStudentFilters();
      loadStudents().then(showListed);
    });
    $('#btn-clear-students').onclick = () => { clearStudentFilters(); loadStudents(); $('#student-q').focus(); };
    $('#btn-bulk').onclick = () => openBulk(studentFilter());
    $('#btn-import').onclick = openImport;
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
      if (b) { setFormYear(Number(b.dataset.y)); trimPicked(); }
    });
    $('#sf-program').addEventListener('change', () => {
      const p = programOf($('#sf-program').value);
      const first = p && Math.ceil(p.semesters[0].semester / 2);   // a program known from semester VII on starts in year 4
      if (first > formYear()) setFormYear(first);
      trimPicked();
    });
    $('#sf-all').onclick = pickAllRows;
    $('#sf-none').onclick = () => { S.picked = new Set(); renderStudentPicker(); };

    $('#btn-add-course').onclick = openCourseForm;
    $('#course-form').addEventListener('submit', submitCourse);
    $('#cf-days').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b) b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
    });
    bindSections();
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
      const ctab = e.target.closest('[data-ctab]');
      if (ctab) { showCourseTab(ctab.dataset.ctab); return; }
      const prog = e.target.closest('[data-open-program]');
      if (prog) { S.pcode = prog.dataset.openProgram; setView('programs'); openDetail(true); return; }
      const inCatalog = e.target.closest('[data-program-courses]');
      if (inCatalog) { showProgramCourses(inCatalog.dataset.programCourses); return; }
      if (e.target.closest('[data-retry-syllabus]')) { loadCourse(); return; }
      const courseChip = e.target.closest('[data-course]');
      if (courseChip) {
        // the seat chart and the map are about seats and prerequisites, a scheme table is about content
        if (!courseChip.closest('#chain')) S.ctab = S.view === 'programs' ? 'syllabus' : 'manage';
        openCourse(courseChip.dataset.course);
        return;
      }
      const stu = e.target.closest('[data-open-student]');
      if (stu) { showStudentInList(stu.dataset.openStudent); setView('students'); selectStudent(stu.dataset.openStudent); openDetail(true); return; }
      const list = e.target.closest('[data-show]');
      if (list) { showStudents(JSON.parse(list.dataset.show)); return; }
      const many = e.target.closest('[data-bulk]');
      if (many) { openBulk(JSON.parse(many.dataset.bulk)); return; }
      const fill = e.target.closest('[data-bulk-course]');
      if (fill) { openBulk({ with: 'eligible', course: fill.dataset.bulkCourse }, fill.dataset.bulkCourse); return; }
      const seats = e.target.closest('[data-more-seats]');
      if (seats) { addSeats(seats.dataset.moreSeats, Number(seats.dataset.capacity)); return; }
      if (e.target.closest('#cap-save')) saveCapacity();
      if (e.target.closest('#req-add-btn')) changePrereq('add', $('#req-add').value);
    });
    $('#course-q').addEventListener('input', debounce(loadCourses, 150));
    $('#course-list').addEventListener('click', e => {
      const b = e.target.closest('[data-code]');
      if (b) { selectCourse(b.dataset.code); openDetail(true); }
    });
    $('#semester-filter').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      S.semester = b.dataset.semester;
      press('#semester-filter', 'semester', S.semester);
      loadCourses();
    });
    [['#dept-filter', 'dept'], ['#program-filter', 'program']].forEach(([sel, key]) => {
      $(sel).addEventListener('change', e => { S[key] = e.target.value; loadCourses(); });
    });
    $('#course-detail').addEventListener('keydown', e => {
      if (!e.target.matches('[data-ctab]') || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
      const other = $$('[data-ctab]').find(b => b !== e.target);
      showCourseTab(other.dataset.ctab);
      other.focus();
    });
    $('#program-list').addEventListener('click', e => {
      const b = e.target.closest('[data-program]');
      if (b) { selectProgram(b.dataset.program); openDetail(true); }
    });
    $('#graph-program').addEventListener('change', e => { S.graphProgram = e.target.value; if (S.graph) renderGraph(); });
    $('#btn-singles').onclick = () => { S.linkedOnly = !S.linkedOnly; if (S.graph) renderGraph(); };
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
    // toggle events do not bubble, so they are caught on the way down
    document.addEventListener('toggle', e => {
      const key = e.target.dataset && e.target.dataset.fold;
      if (!key) return;
      if (e.target.open) S.folds.add(key); else S.folds.delete(key);
      if (e.target.closest('#graph')) drawLinks($('#graph'));
    }, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('beforeprint', fillPrintSheet);
    Motion.slider($('.views'), '[aria-current="page"]');
    Motion.slider($('.subtabs'), '[aria-selected="true"]');
    ['#semester-filter', '#sf-year', '#sec-method'].forEach(id => Motion.slider($(id), '[aria-pressed="true"]'));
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
