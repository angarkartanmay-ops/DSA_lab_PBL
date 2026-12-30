// Landing page motion: reveals each pathway stage once, and ties the progress
// line and the top bar to scroll. All work runs in one requestAnimationFrame
// per scroll, and only transforms change, so it holds 60 FPS on modest PCs.
(function () {
  var root = document.documentElement;
  root.classList.add('js');
  var stages = [].slice.call(document.querySelectorAll('.pw-stage'));
  var track = document.querySelector('.pw-track');
  var fill = document.querySelector('.pw-fill');
  var bar = document.querySelector('.lp-progress span');

  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add('is-visible'); io.unobserve(e.target); }
      });
    }, { rootMargin: '0px 0px -15% 0px' });
    stages.forEach(function (s) { io.observe(s); });
  } else {
    stages.forEach(function (s) { s.classList.add('is-visible'); });
  }

  // Stage centres are measured once (and again on resize), never mid-frame.
  var centres = [];
  function measure() {
    centres = stages.map(function (s) { return s.offsetTop + s.offsetHeight / 2; });
  }

  var queued = false, active = -1;
  function frame() {
    queued = false;
    // read first
    var vh = window.innerHeight, doc = root.scrollHeight - vh, y = window.scrollY;
    var r = track ? track.getBoundingClientRect() : null;
    // then write
    bar.style.setProperty('--sp', doc > 0 ? Math.min(1, y / doc).toFixed(4) : '0');
    if (!r) return;
    var mid = vh * 0.55;
    var p = Math.max(0, Math.min(1, (mid - r.top) / r.height));
    fill.style.setProperty('--p', p.toFixed(4));
    var reach = p * r.height, now = -1;
    for (var i = 0; i < centres.length; i++) if (centres[i] <= reach) now = i;
    if (now !== active) {
      active = now;
      stages.forEach(function (s, i) {
        s.classList.toggle('is-active', i === now);
        s.classList.toggle('is-past', i < now);
      });
    }
  }
  function onScroll() {
    if (!queued) { queued = true; requestAnimationFrame(frame); }
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', function () { measure(); onScroll(); }, { passive: true });
  window.addEventListener('load', function () { measure(); onScroll(); });
  measure();
  frame();
})();
