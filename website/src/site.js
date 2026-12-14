/* entity — website design script.
   Four small behaviours: theme, sticky-bar state, section spy, reveal.
   No framework and no composables — one DOM script that reads the rendered
   page, imported by `main.js` after the app mounts. */
(function () {
  'use strict';

  var root = document.documentElement;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ── theme ────────────────────────────────────────────────────────── */
  var THEME_KEY = 'entity-site-theme';
  var btn = document.getElementById('theme-btn');

  function apply(theme) {
    root.setAttribute('data-theme', theme);
    var dark = theme === 'dark';
    if (btn) {
      btn.setAttribute('aria-pressed', String(dark));
      btn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
    }
  }

  var stored = null;
  try { stored = localStorage.getItem(THEME_KEY); } catch (e) { stored = null; }
  var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  apply(stored || (prefersDark ? 'dark' : 'light'));

  if (btn) {
    btn.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      apply(next);
      try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* private mode */ }
    });
  }

  /* ── sticky bar ───────────────────────────────────────────────────── */
  var top = document.getElementById('top-bar');
  var onScroll = function () {
    if (!top) return;
    top.classList.toggle('is-scrolled', window.scrollY > 8);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* ── section spy ──────────────────────────────────────────────────── */
  var links = Array.prototype.slice.call(document.querySelectorAll('.rail-nav a[data-spy]'));
  var sections = links
    .map(function (a) {
      var id = a.getAttribute('href').slice(1);
      return document.getElementById(id);
    })
    .filter(Boolean);

  function setActive(id) {
    links.forEach(function (a) {
      a.classList.toggle('is-active', a.getAttribute('href') === '#' + id);
    });
  }
  setActive(sections.length ? sections[0].id : '');

  if ('IntersectionObserver' in window && sections.length) {
    var visible = new Set();
    var spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) visible.add(e.target.id);
        else visible.delete(e.target.id);
      });
      // the first visible section in document order wins
      var first = sections.filter(function (s) { return visible.has(s.id); })[0];
      if (first) setActive(first.id);
    }, { rootMargin: '-96px 0px -58% 0px', threshold: 0 });
    sections.forEach(function (s) { spy.observe(s); });
  } else {
    window.addEventListener('scroll', function () {
      var at = sections[0];
      sections.forEach(function (s) {
        if (s.getBoundingClientRect().top < 140) at = s;
      });
      if (at) setActive(at.id);
    }, { passive: true });
  }

  /* ── copy the file ────────────────────────────────────────────────── */
  document.querySelectorAll('[data-copy]').forEach(function (button) {
    button.addEventListener('click', function () {
      var panel = button.closest('.code');
      var pre = panel && panel.querySelector('pre');
      if (!pre) return;
      var text = pre.innerText;
      var done = function () {
        var was = button.textContent;
        button.textContent = 'Copied';
        button.classList.add('is-done');
        setTimeout(function () {
          button.textContent = was;
          button.classList.remove('is-done');
        }, 1600);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, done);
      } else {
        done();
      }
    });
  });

  /* ── reveal on enter ──────────────────────────────────────────────── */
  var revealables = document.querySelectorAll('.reveal');
  if (reduce || !('IntersectionObserver' in window)) {
    revealables.forEach(function (el) { el.classList.add('in'); });
  } else {
    var show = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        e.target.classList.add('in');
        show.unobserve(e.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.06 });
    revealables.forEach(function (el) { show.observe(el); });
  }
})();
