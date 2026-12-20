// GADELO — admin page editor, 2단계 (P1, 2026-12-20).
// Loaded after js/admin-pages.js; uses window.gadeloPageEditor.
//
//   1. 디자인 패널   — Figma-style right panel (크기·여백·채우기·글자·테두리)
//                      instead of GrapesJS's raw CSS sectors (kept under 고급).
//                      Number fields scrub: drag the label left/right.
//   2. 여백 손잡이   — padding handles drawn on the selected element; drag them.
//   3. 치수·간격     — W×H badge under the selection; hold Alt and hover another
//                      element to see the distance (Figma style).
//   4. 화면별 수정   — in 태블릿/모바일 the style edits go to that screen only
//                      (GrapesJS media rules); a coloured bar says so.
//   5. 링크          — hovering any link shows where it goes + "이동" (anchors
//                      scroll, other pages open in the editor or a new tab).
//   6. 도구          — 선택(V) / 텍스트(T) like Photoshop. In T, one click puts
//                      the caret in text; clicking empty space adds a text box.
(function () {
  'use strict';
  var G = window.gadeloPageEditor;
  if (!G || !G.editor) return;
  var editor = G.editor;
  var $ = function (id) { return document.getElementById(id); };
  var host = document.querySelector('.pe-canvas');
  function fdoc() { try { return editor.Canvas.getDocument(); } catch (e) { return null; } }
  function fwin() { try { return editor.Canvas.getWindow(); } catch (e) { return null; } }
  function frameRect() { return editor.Canvas.getFrameEl().getBoundingClientRect(); }
  function hostRect() { return host.getBoundingClientRect(); }
  function toHost(r) { // element rect inside the frame → px inside .pe-canvas
    var f = frameRect(), h = hostRect();
    return { left: f.left - h.left + r.left, top: f.top - h.top + r.top, width: r.width, height: r.height,
      right: f.left - h.left + r.right, bottom: f.top - h.top + r.bottom };
  }
  function editable(c) { return c && c.get('selectable') !== false && c.get('type') !== 'wrapper'; }
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function px(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }

  // ======================================================================== overlay layer
  var layer = el('div', 'p1-layer');
  host.appendChild(layer);
  var sizeBadge = el('div', 'p1-size'); layer.appendChild(sizeBadge);
  var padBox = el('div', 'p1-padbox'); layer.appendChild(padBox);
  var handles = ['top', 'right', 'bottom', 'left'].map(function (side) {
    var hnd = el('div', 'p1-handle p1-' + side);
    hnd.title = '끌어서 안쪽 여백 조절';
    hnd.dataset.side = side;
    layer.appendChild(hnd);
    return hnd;
  });
  var measure = el('div', 'p1-measure'); layer.appendChild(measure);
  var deviceBar = el('div', 'p1-devbar'); host.appendChild(deviceBar);

  function selEl() { var c = editor.getSelected(); return editable(c) ? c.getEl() : null; }
  function drawSelection() {
    var e = selEl();
    var show = !!e && !previewing() && !editingText();
    sizeBadge.hidden = padBox.hidden = !show;
    handles.forEach(function (h) { h.hidden = !show; });
    if (!show) return;
    var r = toHost(e.getBoundingClientRect());
    var cs = fwin().getComputedStyle(e);
    sizeBadge.textContent = Math.round(r.width) + ' × ' + Math.round(r.height);
    sizeBadge.style.left = (r.left + r.width / 2) + 'px';
    sizeBadge.style.top = (r.bottom + 6) + 'px';
    var p = { top: px(cs.paddingTop), right: px(cs.paddingRight), bottom: px(cs.paddingBottom), left: px(cs.paddingLeft) };
    padBox.style.cssText = 'left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px;' +
      'border-top-width:' + p.top + 'px;border-right-width:' + p.right + 'px;border-bottom-width:' + p.bottom + 'px;border-left-width:' + p.left + 'px;';
    var mid = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    handles[0].style.cssText = 'left:' + (mid.x - 14) + 'px;top:' + (r.top + p.top - 3) + 'px;';
    handles[2].style.cssText = 'left:' + (mid.x - 14) + 'px;top:' + (r.bottom - p.bottom - 3) + 'px;';
    handles[3].style.cssText = 'left:' + (r.left + p.left - 3) + 'px;top:' + (mid.y - 14) + 'px;';
    handles[1].style.cssText = 'left:' + (r.right - p.right - 3) + 'px;top:' + (mid.y - 14) + 'px;';
  }
  var raf;
  function redraw() { cancelAnimationFrame(raf); raf = requestAnimationFrame(function () { drawSelection(); }); }
  function previewing() { return document.body.classList.contains('pe-previewing'); }
  var rteOn = false;
  function editingText() { return rteOn; }

  // padding drag
  handles.forEach(function (h) {
    h.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      // pointer capture: GrapesJS forwards canvas mouse events to this
      // document with frame-relative coordinates, so listen on the handle only
      try { h.setPointerCapture(ev.pointerId); } catch (x) {}
      var e = selEl(); if (!e) return;
      var side = h.dataset.side;
      var prop = 'padding-' + side;
      var start = px(fwin().getComputedStyle(e)[{ top: 'paddingTop', right: 'paddingRight', bottom: 'paddingBottom', left: 'paddingLeft' }[side]]);
      var sx = ev.clientX, sy = ev.clientY;
      var sign = (side === 'top' || side === 'left') ? 1 : -1;
      function move(m) {
        var d = (side === 'top' || side === 'bottom') ? (m.clientY - sy) : (m.clientX - sx);
        var v = Math.max(0, Math.round(start + sign * d));
        setStyle(prop, v + 'px');
        h.setAttribute('data-v', v + 'px');
      }
      function up() { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeAttribute('data-v'); renderPanel(); }
      h.addEventListener('pointermove', move);
      h.addEventListener('pointerup', up);
    });
  });

  // Alt-hover distance (Figma)
  var altDown = false;
  function clearMeasure() { measure.innerHTML = ''; }
  function showMeasure(target) {
    clearMeasure();
    var a = selEl(); if (!a || !target || target === a || a.contains(target) || target.contains(a)) return;
    var A = toHost(a.getBoundingClientRect()), B = toHost(target.getBoundingClientRect());
    var lines = [];
    if (B.top >= A.bottom) lines.push({ v: true, x: (Math.max(A.left, B.left) + Math.min(A.right, B.right)) / 2 || A.left + A.width / 2, y1: A.bottom, y2: B.top });
    else if (A.top >= B.bottom) lines.push({ v: true, x: (Math.max(A.left, B.left) + Math.min(A.right, B.right)) / 2 || A.left + A.width / 2, y1: B.bottom, y2: A.top });
    if (B.left >= A.right) lines.push({ v: false, y: A.top + A.height / 2, x1: A.right, x2: B.left });
    else if (A.left >= B.right) lines.push({ v: false, y: A.top + A.height / 2, x1: B.right, x2: A.left });
    var box = el('div', 'p1-mbox'); box.style.cssText = 'left:' + B.left + 'px;top:' + B.top + 'px;width:' + B.width + 'px;height:' + B.height + 'px;';
    measure.appendChild(box);
    lines.forEach(function (l) {
      var ln = el('div', 'p1-mline');
      var lab = el('span', 'p1-mlabel');
      if (l.v) { ln.style.cssText = 'left:' + l.x + 'px;top:' + l.y1 + 'px;height:' + (l.y2 - l.y1) + 'px;width:1px;'; lab.textContent = Math.round(l.y2 - l.y1); lab.style.cssText = 'left:' + (l.x + 4) + 'px;top:' + ((l.y1 + l.y2) / 2 - 9) + 'px;'; }
      else { ln.style.cssText = 'top:' + l.y + 'px;left:' + l.x1 + 'px;width:' + (l.x2 - l.x1) + 'px;height:1px;'; lab.textContent = Math.round(l.x2 - l.x1); lab.style.cssText = 'top:' + (l.y + 4) + 'px;left:' + ((l.x1 + l.x2) / 2 - 10) + 'px;'; }
      measure.appendChild(ln); measure.appendChild(lab);
    });
  }

  // ======================================================================== links
  var linkTip = el('div', 'p1-link'); linkTip.hidden = true; host.appendChild(linkTip);
  var linkHideT;
  function describeHref(href) {
    if (!href) return '연결된 곳 없음';
    if (href.charAt(0) === '#') return '이 페이지의 ' + href + ' 위치';
    if (/^mailto:/.test(href)) return '메일 보내기 ' + href.slice(7);
    if (/^tel:/.test(href)) return '전화 걸기 ' + href.slice(4);
    var site = location.origin + location.pathname.replace(/[^/]*$/, '');
    if (href.indexOf(site) === 0) href = href.slice(site.length);
    return /^https?:/.test(href) ? '바깥 사이트 ' + href : '사이트 안 ' + href;
  }
  function goLink(href) {
    if (!href) return;
    var site = location.origin + location.pathname.replace(/[^/]*$/, '');
    if (href.indexOf(site) === 0) href = href.slice(site.length);
    if (href.charAt(0) === '#') {
      var t = fdoc().getElementById(href.slice(1));
      if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    var page = href.split('#')[0].split('?')[0];
    var opts = Array.prototype.map.call($('pePage').options, function (o) { return !o.disabled && o.value; });
    if (/^[a-z0-9-]+\.html$/.test(page) && opts.indexOf(page) >= 0) {
      if (confirm(page + ' 페이지를 편집기에서 열까요?')) { $('pePage').value = page; G.openPage(page); }
      return;
    }
    window.open(/^https?:|^mailto:|^tel:/.test(href) ? href : site + href, '_blank', 'noopener');
  }
  function showLink(a) {
    clearTimeout(linkHideT);
    var href = a.getAttribute('href') || '';
    var r = toHost(a.getBoundingClientRect());
    var locked = !!a.closest('[data-gb-lock]');
    linkTip.innerHTML = '<span class="p1-link-to">🔗 ' + describeHref(href).replace(/</g, '&lt;') + '</span>' +
      (href ? '<button type="button" data-go>이동 →</button>' : '') +
      (locked ? '' : '<button type="button" data-edit>링크 바꾸기</button>');
    linkTip.style.left = Math.max(8, r.left) + 'px';
    linkTip.style.top = Math.max(4, r.top - 34) + 'px';
    linkTip.hidden = previewing();
    linkTip._a = a;
  }
  linkTip.addEventListener('mouseenter', function () { clearTimeout(linkHideT); });
  linkTip.addEventListener('mouseleave', function () { linkHideT = setTimeout(function () { linkTip.hidden = true; }, 300); });
  linkTip.addEventListener('click', function (e) {
    var a = linkTip._a; if (!a) return;
    if (e.target.hasAttribute('data-go')) goLink(a.getAttribute('href'));
    if (e.target.hasAttribute('data-edit')) {
      var comp = compOf(a);
      var next = prompt('어디로 연결할까요?\n예) contact.html · #about · https://… · mailto:메일주소', a.getAttribute('href') || '');
      if (next != null && comp) { comp.addAttributes({ href: next.trim() }); editor.select(comp); showLink(a); }
    }
  });
  function compOf(domEl) {
    var hit = null;
    editor.getWrapper().onAll(function (c) { if (!hit && c.getEl && c.getEl() === domEl) hit = c; });
    return hit;
  }

  // ======================================================================== tools (V / T)
  var mode = 'select';
  var tools = el('div', 'p1-tools',
    '<button type="button" data-mode="select" class="on" title="선택 도구 (V)"><svg viewBox="0 0 24 24" width="18" height="18"><path d="M5 3l14 8-6 1.5L10 19z" fill="currentColor"/></svg></button>' +
    '<button type="button" data-mode="text" title="텍스트 도구 (T) — 클릭하면 바로 글자 수정, 빈 곳을 누르면 글상자 추가"><b>T</b></button>');
  host.appendChild(tools);
  function setMode(m) {
    mode = m;
    tools.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.dataset.mode === m); });
    var d = fdoc(); if (d) d.documentElement.classList.toggle('p1-textmode', m === 'text');
    $('peHint').dataset.mode = m;
  }
  tools.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) setMode(b.dataset.mode); });
  function isTextComp(c) { return c && (c.get('type') === 'text' || c.get('type') === 'link' || c.is('text')); }
  function startEditing(c) {
    var e = c.getEl(); if (!e) return;
    editor.select(c);
    setTimeout(function () { e.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: fwin() })); }, 30);
  }

  // ======================================================================== frame listeners
  function bindFrame() {
    var d = fdoc(); if (!d || d.__p1) return;
    d.__p1 = true;
    var s = d.createElement('style');
    s.textContent = [
      'html.p1-textmode [data-gjs-type="text"], html.p1-textmode [data-gjs-type="link"], html.p1-textmode p, html.p1-textmode h1, html.p1-textmode h2, html.p1-textmode h3, html.p1-textmode h4, html.p1-textmode span, html.p1-textmode li{cursor:text !important;}',
      'html.p1-textmode [data-gb-region] *{cursor:crosshair;}',
      'a[href]:hover{outline:1px dashed rgba(31,111,235,.7);outline-offset:2px;}'
    ].join('\n');
    d.head.appendChild(s);
    d.addEventListener('mouseover', function (e) {
      var a = e.target.closest && e.target.closest('a[href]');
      if (a) showLink(a); else { clearTimeout(linkHideT); linkHideT = setTimeout(function () { linkTip.hidden = true; }, 400); }
      if (altDown) showMeasure(e.target);
    }, true);
    d.addEventListener('mousemove', function (e) { altDown = e.altKey; if (!altDown) clearMeasure(); }, true);
    d.addEventListener('scroll', function () { redraw(); clearMeasure(); linkTip.hidden = true; }, true);
    // text tool: one click → caret; empty space → new text box
    d.addEventListener('mousedown', function (e) {
      if (mode !== 'text' || previewing()) return;
      if (e.target.closest && e.target.closest('[data-gb-lock]')) return;
      var c = compOf(e.target.nodeType === 1 ? e.target : e.target.parentNode);
      if (!c || !editable(c)) return;
      var tc = c; while (tc && !isTextComp(tc) && tc.parent()) { if (!editable(tc.parent())) break; tc = tc.parent(); if (isTextComp(tc)) break; }
      if (isTextComp(c)) { e.preventDefault(); e.stopPropagation(); if (!rteOn || editor.getSelected() !== c) startEditing(c); return; }
      if (tc && isTextComp(tc)) { e.preventDefault(); e.stopPropagation(); startEditing(tc); return; }
      // empty space: add a paragraph inside the clicked box (or right after it)
      e.preventDefault(); e.stopPropagation();
      var target = c.get('droppable') !== false && !c.is('image') ? c : c.parent();
      var at = target === c ? c.components().length : c.parent().components().indexOf(c) + 1;
      var added = target.components().add('<p>텍스트를 입력하세요</p>', { at: at });
      var nc = Array.isArray(added) ? added[0] : added;
      setMode('select');
      if (nc) startEditing(nc);
    }, true);
    d.addEventListener('keydown', onKey);
  }
  function onKey(e) {
    var t = e.target;
    var typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (e.key === 'Alt') { altDown = true; }
    if (typing || e.metaKey || e.ctrlKey) return;
    if (e.key === 'v' || e.key === 'V') setMode('select');
    else if (e.key === 't' || e.key === 'T') setMode('text');
    else if (e.key === 'Escape') { editor.select(null); setMode('select'); }
  }
  document.addEventListener('keydown', onKey);
  document.addEventListener('keyup', function (e) { if (e.key === 'Alt') { altDown = false; clearMeasure(); } });

  // ======================================================================== device bar
  function updateDeviceBar() {
    var dev = editor.getDevice();
    var label = { Tablet: '태블릿', Mobile: '모바일' }[dev];
    deviceBar.hidden = !label;
    if (label) deviceBar.innerHTML = '📱 <b>' + label + ' 화면만</b> 고치는 중 — 색·크기·여백 같은 모양은 PC 화면에 영향 없어요. (글자 내용 수정은 모든 화면에 같이 적용돼요)';
    deviceBar.className = 'p1-devbar ' + (dev === 'Mobile' ? 'm' : 't');
  }
  editor.on('change:device', function () { updateDeviceBar(); setTimeout(redraw, 300); renderPanel(); });

  // ======================================================================== design panel
  var stylesBody = $('peStyles');
  var panel = el('div', 'p1-panel');
  stylesBody.parentNode.insertBefore(panel, stylesBody);
  var adv = el('details', 'p1-adv', '<summary>고급 설정 (모든 속성)</summary>');
  stylesBody.parentNode.insertBefore(adv, stylesBody);
  adv.appendChild(stylesBody);
  var tabBtn = document.querySelector('.pe-tab[data-tab="styles"]');
  if (tabBtn) tabBtn.textContent = '디자인';

  function target() { return editor.StyleManager.getSelected(); }
  function getStyle(prop) {
    var t = target(); var v = t && t.getStyle ? (t.getStyle() || {})[prop] : '';
    return v == null ? '' : String(v).replace(/ ?!important/, '');
  }
  function computed(prop) {
    var e = selEl(); if (!e) return '';
    return fwin().getComputedStyle(e).getPropertyValue(prop);
  }
  function setStyle(prop, value) {
    var s = {}; s[prop] = value;
    editor.StyleManager.addStyleTargets(s, {});
    redraw();
  }
  function scrubField(prop, label, opts) {
    opts = opts || {};
    var cur = getStyle(prop);
    var ph = computed(prop);
    var wrap = el('label', 'p1-num' + (opts.small ? ' sm' : ''),
      '<span class="p1-scrub" title="좌우로 끌어서 조절">' + label + '</span><input type="text" value="' + cur.replace(/"/g, '&quot;') + '" placeholder="' + (ph || 'auto').replace(/"/g, '&quot;') + '">');
    var inp = wrap.querySelector('input');
    function commit(v) {
      v = String(v).trim();
      if (/^-?\d+(\.\d+)?$/.test(v)) v += (opts.unit != null ? opts.unit : 'px');
      setStyle(prop, v);
    }
    inp.addEventListener('change', function () { commit(inp.value); });
    inp.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      var n = px(inp.value || inp.placeholder) + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : (opts.step || 1));
      inp.value = (opts.unit === '' ? Math.round(n * 100) / 100 : Math.round(n)) + (opts.unit != null ? opts.unit : 'px');
      commit(inp.value);
    });
    var scrub = wrap.querySelector('.p1-scrub');
    scrub.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      try { scrub.setPointerCapture(e.pointerId); } catch (x) {}
      var start = px(inp.value || inp.placeholder), sx = e.clientX;
      var unit = opts.unit != null ? opts.unit : ((inp.value || inp.placeholder).match(/[a-z%]+$/i) || ['px'])[0];
      document.body.classList.add('p1-scrubbing');
      function mv(m) {
        var n = start + (m.clientX - sx) * (opts.step || 1) * (m.shiftKey ? 10 : 1);
        if (opts.min != null) n = Math.max(opts.min, n);
        n = opts.unit === '' ? Math.round(n * 100) / 100 : Math.round(n);
        inp.value = n + unit;
        setStyle(prop, inp.value);
      }
      function up() { scrub.removeEventListener('pointermove', mv); scrub.removeEventListener('pointerup', up); document.body.classList.remove('p1-scrubbing'); }
      scrub.addEventListener('pointermove', mv); scrub.addEventListener('pointerup', up);
    });
    return wrap;
  }
  function selectField(prop, label, options) {
    var cur = getStyle(prop);
    var wrap = el('label', 'p1-sel', '<span>' + label + '</span><select>' +
      '<option value="">기본</option>' + options.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === cur ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>');
    wrap.querySelector('select').onchange = function (e) { setStyle(prop, e.target.value); };
    return wrap;
  }
  function colorField(prop, label) {
    var cur = getStyle(prop);
    var comp = computed(prop);
    var hex = toHex(cur || comp);
    var wrap = el('label', 'p1-color', '<span>' + label + '</span><input type="color" value="' + hex + '"><input type="text" value="' + cur.replace(/"/g, '&quot;') + '" placeholder="' + (comp || '').replace(/"/g, '&quot;') + '"><button type="button" title="원래대로">↺</button>');
    var c = wrap.querySelector('input[type=color]'), t = wrap.querySelector('input[type=text]');
    c.oninput = function () { t.value = c.value; setStyle(prop, c.value); };
    t.onchange = function () { setStyle(prop, t.value.trim()); };
    wrap.querySelector('button').onclick = function (e) { e.preventDefault(); setStyle(prop, ''); renderPanel(); };
    return wrap;
  }
  function toHex(v) {
    var m = String(v || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (m) return '#' + [m[1], m[2], m[3]].map(function (x) { return ('0' + (+x).toString(16)).slice(-2); }).join('');
    if (/^#[0-9a-f]{6}$/i.test(v)) return v;
    if (/^#[0-9a-f]{3}$/i.test(v)) return '#' + v.slice(1).split('').map(function (x) { return x + x; }).join('');
    return '#000000';
  }
  function segField(prop, label, options) {
    var cur = getStyle(prop) || computed(prop);
    var wrap = el('div', 'p1-seg', '<span>' + label + '</span><div>' + options.map(function (o) {
      return '<button type="button" data-v="' + o[0] + '" class="' + (o[0] === cur ? 'on' : '') + '" title="' + o[2] + '">' + o[1] + '</button>';
    }).join('') + '</div>');
    wrap.querySelectorAll('button').forEach(function (b) { b.onclick = function () { setStyle(prop, b.dataset.v); renderPanel(); }; });
    return wrap;
  }
  function section(title, nodes) {
    var s = el('div', 'p1-sec', '<div class="p1-sec-h">' + title + '</div>');
    var body = el('div', 'p1-sec-b');
    nodes.forEach(function (n) { if (n) body.appendChild(n); });
    s.appendChild(body);
    return s;
  }
  function boxModel() {
    var b = el('div', 'p1-box');
    b.appendChild(el('div', 'p1-box-cap', '바깥 여백 · <i>안쪽 여백</i>'));
    var grid = el('div', 'p1-box-grid');
    [['margin-top', 'mt'], ['padding-top', 'pt'], ['margin-left', 'ml'], ['padding-left', 'pl'], ['padding-right', 'pr'], ['margin-right', 'mr'], ['padding-bottom', 'pb'], ['margin-bottom', 'mb']].forEach(function (p) {
      var f = scrubField(p[0], { mt: '↑', mb: '↓', ml: '←', mr: '→', pt: '↑', pb: '↓', pl: '←', pr: '→' }[p[1]], { small: true, min: p[0].indexOf('padding') === 0 ? 0 : null });
      f.classList.add('p1-' + p[1]);
      grid.appendChild(f);
    });
    grid.appendChild(el('div', 'p1-box-core', '내용'));
    b.appendChild(grid);
    return b;
  }

  var FONTS = [["'Black Ops One',cursive", 'Black Ops One (제목)'], ["'PT Serif',Georgia,serif", 'PT Serif (본문)'], ["'Space Mono',monospace", 'Space Mono (작은 글씨)'],
    ["'Black Han Sans',sans-serif", '검은고딕 (Black Han Sans)'], ["'Noto Serif KR',serif", '본명조 (Noto Serif KR)'], ["'Noto Sans KR',sans-serif", '본고딕 (Noto Sans KR)']];
  function renderPanel() {
    panel.innerHTML = '';
    var c = editor.getSelected();
    if (!editable(c)) {
      panel.appendChild(el('p', 'p1-empty', '화면에서 고칠 요소를 클릭하세요.<br><br>' +
        '<b>V</b> 선택 도구 · <b>T</b> 텍스트 도구<br><b>Alt</b>를 누른 채 다른 요소에 마우스를 올리면 간격이 보여요.<br>선택한 요소 안쪽의 <b>파란 손잡이</b>를 끌면 여백이 바뀌어요.'));
      return;
    }
    var name = c.getName ? c.getName() : c.get('tagName');
    var dev = { Tablet: ' · 태블릿만', Mobile: ' · 모바일만' }[editor.getDevice()] || '';
    panel.appendChild(el('div', 'p1-title', '<b>' + String(name).replace(/</g, '&lt;') + '</b><small>' + dev + '</small>'));
    var isText = isTextComp(c) || /^(h[1-6]|p|span|a|li|button|label)$/i.test(c.get('tagName') || '');
    var isImg = c.is('image');
    var href = c.getAttributes().href;
    if (c.get('tagName') === 'a' || href != null) {
      var lk = el('div', 'p1-linkrow', '<span>🔗 링크</span><input type="text" value="' + String(href || '').replace(/"/g, '&quot;') + '" placeholder="contact.html · #about · https://…"><button type="button">이동</button>');
      var li = lk.querySelector('input');
      li.onchange = function () { c.addAttributes({ href: li.value.trim() }); };
      lk.querySelector('button').onclick = function () { goLink(li.value.trim()); };
      panel.appendChild(lk);
    }
    if (isImg) {
      var ib = el('div', 'p1-imgrow', '<button type="button" class="pe-ghost">사진 바꾸기</button><input type="text" placeholder="사진 설명 (alt)" value="' + String(c.getAttributes().alt || '').replace(/"/g, '&quot;') + '">');
      ib.querySelector('button').onclick = function () { editor.runCommand('core:open-assets', { target: c, types: ['image'], accept: 'image/*' }); };
      ib.querySelector('input').onchange = function (e) { c.addAttributes({ alt: e.target.value }); };
      panel.appendChild(ib);
    }
    panel.appendChild(section('크기', [
      el('div', 'p1-row2'),
    ]));
    var sz = panel.lastChild.querySelector('.p1-row2');
    sz.appendChild(scrubField('width', '너비', { min: 0 }));
    sz.appendChild(scrubField('height', '높이', { min: 0 }));
    sz.appendChild(scrubField('max-width', '최대 너비', { min: 0 }));
    sz.appendChild(scrubField('min-height', '최소 높이', { min: 0 }));
    panel.appendChild(section('여백', [boxModel()]));
    if (isText) {
      var tx = el('div', 'p1-row2');
      tx.appendChild(scrubField('font-size', '크기', { min: 6 }));
      tx.appendChild(scrubField('line-height', '줄 간격', { unit: '', step: 0.05, min: 0 }));
      tx.appendChild(scrubField('letter-spacing', '자간', { step: 0.5 }));
      panel.appendChild(section('글자', [
        selectField('font-family', '글꼴', FONTS),
        selectField('font-weight', '굵기', [['300', '얇게'], ['400', '보통'], ['600', '조금 굵게'], ['700', '굵게'], ['900', '아주 굵게']]),
        tx,
        colorField('color', '글자 색'),
        segField('text-align', '정렬', [['left', '⟸', '왼쪽'], ['center', '≡', '가운데'], ['right', '⟹', '오른쪽'], ['justify', '☰', '양쪽']])
      ]));
    }
    panel.appendChild(section('채우기', [
      colorField('background-color', '배경 색'),
      (function () {
        var r = el('div', 'p1-bgimg', '<span>배경 사진</span><button type="button" class="pe-ghost">고르기</button><button type="button" class="pe-ghost">빼기</button>');
        var bs = r.querySelectorAll('button');
        bs[0].onclick = function () {
          editor.runCommand('core:open-assets', { types: ['image'], accept: 'image/*', select: function (asset, complete) {
            setStyle('background-image', 'url("' + asset.getSrc() + '")');
            if (!getStyle('background-size')) setStyle('background-size', 'cover');
            if (!getStyle('background-position')) setStyle('background-position', 'center');
            if (complete) editor.Modal.close();
          } });
        };
        bs[1].onclick = function () { setStyle('background-image', 'none'); };
        return r;
      })(),
      scrubField('opacity', '투명도', { unit: '', step: 0.01, min: 0 })
    ]));
    var bd = el('div', 'p1-row2');
    bd.appendChild(scrubField('border-radius', '모서리', { min: 0 }));
    bd.appendChild(scrubField('border-width', '테두리 두께', { min: 0 }));
    panel.appendChild(section('테두리·그림자', [
      bd,
      selectField('border-style', '테두리 모양', [['none', '없음'], ['solid', '실선'], ['dashed', '점선'], ['dotted', '점']]),
      colorField('border-color', '테두리 색'),
      selectField('box-shadow', '그림자', [['none', '없음'], ['0 2px 8px rgba(0,0,0,.15)', '약하게'], ['0 10px 30px rgba(0,0,0,.25)', '보통'], ['0 24px 60px rgba(0,0,0,.4)', '강하게']])
    ]));
    if (/^(div|section|ul|ol|header|footer|main|aside|nav)$/i.test(c.get('tagName') || '') && c.components().length > 1) {
      panel.appendChild(section('안에 든 것 배치', [
        segField('display', '방식', [['block', '↓ 세로', '위에서 아래로 쌓기'], ['flex', '→ 가로', '옆으로 나란히']]),
        scrubField('gap', '사이 간격', { min: 0 }),
        segField('align-items', '세로 맞춤', [['flex-start', '위', '위'], ['center', '가운데', '가운데'], ['flex-end', '아래', '아래'], ['stretch', '늘림', '꽉 채우기']]),
        segField('justify-content', '가로 맞춤', [['flex-start', '왼쪽', '왼쪽'], ['center', '가운데', '가운데'], ['flex-end', '오른쪽', '오른쪽'], ['space-between', '양끝', '양끝 벌리기']])
      ]));
    }
  }

  // ======================================================================== wiring
  editor.on('component:selected component:deselected', function () { renderPanel(); redraw(); });
  editor.on('component:styleUpdate component:update', redraw);
  editor.on('canvas:frame:load', function () { bindFrame(); setMode(mode); updateDeviceBar(); });
  editor.on('rte:enable', function () { rteOn = true; sizeBadge.hidden = padBox.hidden = true; handles.forEach(function (h) { h.hidden = true; }); });
  editor.on('rte:disable', function () { rteOn = false; redraw(); });
  window.addEventListener('resize', redraw);
  setInterval(function () { if (selEl()) drawSelection(); }, 600); // keeps handles in place after reflows (images loading etc.)
  var tries = 0;
  (function waitFrame() { if (fdoc() && fdoc().head) { bindFrame(); setMode('select'); updateDeviceBar(); } else if (tries++ < 50) setTimeout(waitFrame, 200); })();
  renderPanel();
  G.p1 = { setMode: setMode, goLink: goLink, renderPanel: renderPanel };
})();
