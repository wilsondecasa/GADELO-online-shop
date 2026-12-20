// GADELO 연출 엔진 (gb-fx) — 2026-12-20. Pairs with css/gb-fx.css.
// Loaded in <head> (no defer) so the "hidden until revealed" state is set
// before the first paint — no flash of content that then disappears.
//   - data-gb-anim     → revealed once when scrolled into view
//   - data-gb-video    → background video injected behind the content
//   - .gb-marquee      → track duplicated once so the loop is seamless
// Inside the admin editor canvas it runs in "editing" mode: nothing is
// hidden, and the editor calls gbFx.replay() / gbFx.refresh() itself.
(function () {
  'use strict';
  var root = document.documentElement;
  var editing = false;
  try { editing = window.parent !== window && !!window.parent.gadeloPageEditor; } catch (e) {}
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (editing) root.classList.add('gb-editing');
  else if (!reduce && 'IntersectionObserver' in window) root.classList.add('gb-fx');

  var io = null;
  function observeReveal() {
    var els = document.querySelectorAll('[data-gb-anim]:not(.gb-in)');
    if (!root.classList.contains('gb-fx')) return;
    if (!io) {
      io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) { en.target.classList.add('gb-in'); io.unobserve(en.target); }
        });
      }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    }
    els.forEach(function (el) { io.observe(el); });
  }

  function videos() {
    document.querySelectorAll('[data-gb-video]').forEach(function (el) {
      var src = el.getAttribute('data-gb-video');
      var v = el.querySelector(':scope > video.gb-bgvideo');
      if (!src) { if (v) v.remove(); return; }
      if (v && v.getAttribute('src') === src) return;
      if (v) v.remove();
      v = document.createElement('video');
      v.className = 'gb-bgvideo';
      v.muted = true; v.loop = true; v.autoplay = true; v.playsInline = true;
      v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('aria-hidden', 'true');
      v.preload = 'metadata';
      v.src = src;
      el.insertBefore(v, el.firstChild);
      var p = v.play && v.play();
      if (p && p.catch) p.catch(function () {});
    });
  }

  function marquees() {
    if (editing) return;
    document.querySelectorAll('.gb-marquee-track:not([data-gb-cloned])').forEach(function (track) {
      var kids = Array.prototype.slice.call(track.children);
      kids.forEach(function (k) {
        var c = k.cloneNode(true);
        c.setAttribute('aria-hidden', 'true');
        track.appendChild(c);
      });
      track.setAttribute('data-gb-cloned', '');
    });
  }

  function refresh() { observeReveal(); videos(); marquees(); }

  // Editor only: play every reveal animation once so the effect can be seen.
  function replay() {
    var els = document.querySelectorAll('[data-gb-anim]');
    root.classList.add('gb-fx');
    els.forEach(function (el) { el.classList.remove('gb-in'); });
    void root.offsetWidth;
    setTimeout(function () {
      els.forEach(function (el) { el.classList.add('gb-in'); });
      setTimeout(function () {
        if (editing) {
          root.classList.remove('gb-fx');
          els.forEach(function (el) { el.classList.remove('gb-in'); });
        }
      }, 2600);
    }, 60);
  }

  window.gbFx = { refresh: refresh, replay: replay };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', refresh);
  else refresh();
})();
