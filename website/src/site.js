/* entity — website design script.
   Four small behaviours: theme, sticky-bar state, section spy, reveal.
   No framework and no composables — one DOM script that reads the rendered
   page, imported by `main.js` after the app mounts. */
import { sfx } from './sfx.js'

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

  /* ── small-screen nav ─────────────────────────────────────────────── */
  var navToggle = document.getElementById('nav-toggle');
  var primaryNav = document.getElementById('primary-nav');

  function setMenu(open) {
    if (!top || !navToggle) return;
    top.classList.toggle('is-menu-open', open);
    navToggle.setAttribute('aria-expanded', String(open));
    navToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  }

  if (navToggle && primaryNav) {
    navToggle.addEventListener('click', function () {
      setMenu(!top.classList.contains('is-menu-open'));
    });
    primaryNav.addEventListener('click', function (e) {
      if (e.target.closest('a')) setMenu(false);
    });
    document.addEventListener('click', function (e) {
      if (!top.classList.contains('is-menu-open')) return;
      if (e.target.closest('#top-bar')) return;
      setMenu(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' || e.key === 'Esc') setMenu(false);
    });
    window.addEventListener('resize', function () {
      if (window.innerWidth > 940) setMenu(false);
    });
  }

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

  /* ── the cast: eyes follow the pointer, a click hops and throws sparks ── */
  /* One listener for the page: every character reads the same two custom
     properties (so the gaze costs nothing per character), and the section's
     grid reads where the pointer is in pixels, so the lit copy of it follows. */
  if (!reduce) {
    var lits = document.querySelectorAll('.lit');
    var px = 0, py = 0, gx = 0, gy = 0, queued = false;
    var flush = function () {
      queued = false;
      root.style.setProperty('--gx', (px * 3.6).toFixed(2) + 'px');
      root.style.setProperty('--gy', (py * 2.8).toFixed(2) + 'px');
      root.style.setProperty('--mx', px.toFixed(3));
      root.style.setProperty('--my', py.toFixed(3));
      /* read the rects here, once a frame at most, never per pointer event */
      for (var i = 0; i < lits.length; i++) {
        var box = lits[i].getBoundingClientRect();
        lits[i].style.setProperty('--px', (gx - box.left).toFixed(0) + 'px');
        lits[i].style.setProperty('--py', (gy - box.top).toFixed(0) + 'px');
      }
    };
    window.addEventListener('pointermove', function (e) {
      px = Math.max(-0.445, Math.min(0.445, e.clientX / innerWidth - 0.5));
      py = Math.max(-0.4285, Math.min(0.4285, e.clientY / innerHeight - 0.5));
      gx = e.clientX;
      gy = e.clientY;
      if (!queued) {
        queued = true;
        requestAnimationFrame(flush);
      }
    }, { passive: true });
  }

  /* Seven pixel sparks in the app's six colours, thrown from where it was hit. */
  var SPARKS = ['#f8b956', '#ec8b55', '#cfe36f', '#8adfc6', '#8db6ed', '#d59aeb'];

  function drop(el) { el.remove(); }

  function sparkAt(x, y) {
    for (var i = 0, el; i < 7; i++) {
      el = document.createElement('i');
      el.className = 'spark';
      el.style.background = SPARKS[i % SPARKS.length];
      el.style.left = x + 'px';
      el.style.top = y + 'px';
      el.style.setProperty('--sx', (Math.random() * 120 - 60).toFixed(0) + 'px');
      el.style.setProperty('--sy', (Math.random() * -110 - 20).toFixed(0) + 'px');
      document.body.append(el);
      setTimeout(drop, 620, el);
    }
  }

  /* Every press answers: a character pops, anything else you can press ticks —
     one handler, so no control is silent while its neighbour sings. */
  document.addEventListener('click', function (e) {
    var ent = e.target.closest('.ent, .perch');
    if (ent) {
      ent.classList.remove('is-pop');
      void ent.offsetWidth;
      ent.classList.add('is-pop');
      setTimeout(function () { ent.classList.remove('is-pop'); }, 460);
      sfx.pop();
      if (reduce) return;
      var box = ent.getBoundingClientRect();
      sparkAt(box.left + box.width / 2, box.top + box.height * 0.42);
      return;
    }
    var act = e.target.closest('a[href], button');
    if (!act || act.disabled) return;
    if (act.dataset.sfx === 'roll') sfx.roll();
    else sfx.tick();
  });

  /* ── the lightbox: every screenshot opens at its own size ──────────── */
  /* One dialog, built on first use, reused for all ten shots. Esc closes it,
     as every dismissible surface on this site does. */
  var lightbox = null
  var lbReturn = null

  function buildLightbox() {
    var box = document.createElement('div')
    box.className = 'lb'
    box.hidden = true
    box.setAttribute('role', 'dialog')
    box.setAttribute('aria-modal', 'true')
    box.setAttribute('aria-label', 'Screenshot')
    box.innerHTML =
      '<button class="lb-x" type="button" aria-label="Close"><span aria-hidden="true">\u00d7</span></button>' +
      '<figure class="lb-fig"><img class="lb-img" alt=""><figcaption class="lb-cap"></figcaption></figure>'
    box.addEventListener('click', function (e) {
      if (e.target === box || e.target.closest('.lb-x')) closeLightbox()
    })
    document.body.append(box)
    return box
  }

  function openLightbox(img) {
    if (!lightbox) lightbox = buildLightbox()
    var shot = lightbox.querySelector('.lb-img')
    shot.src = img.currentSrc || img.src
    shot.alt = img.alt || ''
    var fig = img.closest('figure')
    var note = fig && fig.querySelector('.shot-note')
    lightbox.querySelector('.lb-cap').textContent = note ? note.textContent : img.alt || ''
    lbReturn = img.closest('.zoom')
    lightbox.hidden = false
    document.documentElement.classList.add('is-lb')
    lightbox.querySelector('.lb-x').focus()
  }

  function closeLightbox() {
    if (!lightbox || lightbox.hidden) return
    lightbox.hidden = true
    lightbox.querySelector('.lb-img').removeAttribute('src')
    document.documentElement.classList.remove('is-lb')
    if (lbReturn) lbReturn.focus()
  }

  document.addEventListener('click', function (e) {
    var zoom = e.target.closest('.zoom')
    if (!zoom) return
    openLightbox(zoom.querySelector('img'))
  })

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' || e.key === 'Esc') closeLightbox()
  })

  /* ── the recordings: played when they are about to be seen ─────────── */
  /* Every figure ships its settled still. The loop beside it is 300–950 kB, so it
     is fetched only when the figure is a screen away — and never at all for a
     visitor who asked for less motion. The still is already in the same box, so the
     swap paints over it without a shift. */
  var shots = document.querySelectorAll('img[data-anim]');
  if (shots.length && !reduce && 'IntersectionObserver' in window) {
    var play = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        play.unobserve(e.target);
        e.target.src = e.target.getAttribute('data-anim');
      });
    }, { rootMargin: '200px 0px' });
    shots.forEach(function (img) { play.observe(img); });
  }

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
