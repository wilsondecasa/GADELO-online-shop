// GADELO — admin page editor, 3단계 (P2, 2026-12-20): 자유 배치 섹션.
// Loaded after js/admin-pages-p1.js.
//
// A section with class "gb-free" (data-gb-free) is a Figma-like board:
//   - its children are absolutely positioned; drag them anywhere (GrapesJS
//     absolute drag mode, with snapping guides), resize them with handles;
//   - left / width are stored in % of the section so the layout scales with
//     the screen; top / height stay in px;
//   - in 태블릿/모바일 the position goes to that screen only;
//   - on phones the items stack top-to-bottom by default (data-gb-stack),
//     unless the owner turns that off and arranges the phone layout by hand.
// css/gb-fx.css carries the public-site rules for .gb-free.
(function () {
  'use strict';
  var G = window.gadeloPageEditor;
  if (!G || !G.editor) return;
  var editor = G.editor;
  var SITE = location.origin + location.pathname.replace(/[^/]*$/, '');
  var IMG = new URL('images/hero-poster.jpg', SITE).href;

  function freeParent(c) { var p = c && c.parent(); return p && p.getAttributes()['data-gb-free'] ? p : null; }
  function isFree(c) { return !!(c && c.getAttributes && c.getAttributes()['data-gb-free']); }
  function prepChild(c) {
    if (c.get('dmode') !== 'absolute') c.set({ dmode: 'absolute' });
    if (!c.get('resizable') || c.get('resizable') === false) {
      c.set('resizable', { tl: 1, tc: 0, tr: 1, cl: 1, cr: 1, bl: 1, bc: 1, br: 1, keyHeight: 'height', keyWidth: 'width' });
    }
  }
  function prepAll() {
    editor.getWrapper().find('[data-gb-free]').forEach(function (s) {
      s.set({ droppable: true });
      s.components().forEach(function (c) { if (c.get('type') !== 'textnode') prepChild(c); });
    });
  }
  var prepT;
  editor.on('component:add', function (c) {
    var fp = freeParent(c);
    if (fp && c.get('type') !== 'textnode') {
      prepChild(c);
      // dropped from the block list: give it a spot instead of the flow position
      var st = c.getStyle() || {};
      if (!st.position) {
        var cnt = fp.components().length;
        c.addStyle({ position: 'absolute', left: (6 + (cnt * 4) % 40) + '%', top: (40 + (cnt * 30) % 300) + 'px' });
      }
    }
    clearTimeout(prepT); prepT = setTimeout(prepAll, 50);
  });
  editor.on('canvas:frame:load', function () { setTimeout(prepAll, 300); });
  editor.on('update', function () { clearTimeout(prepT); prepT = setTimeout(prepAll, 200); });

  // ---- drag: our own (GrapesJS's absolute drag mis-measures in a scrolled
  // tablet/mobile frame). Pointer moves are read inside the canvas, the
  // element follows live, and on release the position is written through the
  // style manager so 태블릿/모바일 edits stay on that screen. Snaps to the
  // section's centre/edges and to sibling edges/centres (red guide lines).
  function fdoc() { try { return editor.Canvas.getDocument(); } catch (e) { return null; } }
  var rteOn = false;
  editor.on('rte:enable', function () { rteOn = true; });
  editor.on('rte:disable', function () { rteOn = false; });
  var host = document.querySelector('.pe-canvas');
  var guideLayer = document.createElement('div');
  guideLayer.className = 'p2-guides';
  host.appendChild(guideLayer);
  function frameOff() { var f = editor.Canvas.getFrameEl().getBoundingClientRect(), h = host.getBoundingClientRect(); return { x: f.left - h.left, y: f.top - h.top }; }
  function drawGuides(lines, pr) {
    var o = frameOff();
    guideLayer.innerHTML = lines.map(function (l) {
      return l.v
        ? '<i style="left:' + (o.x + pr.left + l.at) + 'px;top:' + (o.y + pr.top) + 'px;height:' + pr.height + 'px;width:1px"></i>'
        : '<i style="top:' + (o.y + pr.top + l.at) + 'px;left:' + (o.x + pr.left) + 'px;width:' + pr.width + 'px;height:1px"></i>';
    }).join('');
  }
  var SNAP = 6;
  function startDrag(c, e) {
    var el = c.getEl(), fp = freeParent(c), pel = fp.getEl();
    var d = el.ownerDocument;
    var r = el.getBoundingClientRect(), pr = pel.getBoundingClientRect();
    var x0 = r.left - pr.left - pel.clientLeft, y0 = r.top - pr.top - pel.clientTop;
    var sx = e.clientX, sy = e.clientY, moved = false;
    var W = pel.clientWidth || 1, H = pel.clientHeight || 1;
    // snap targets (x and y lines inside the section)
    var xs = [0, W / 2, W], ys = [0, H / 2, H];
    fp.components().forEach(function (o) {
      if (o === c) return; var oe = o.getEl(); if (!oe || !oe.getBoundingClientRect) return;
      var q = oe.getBoundingClientRect();
      var ox = q.left - pr.left - pel.clientLeft, oy = q.top - pr.top - pel.clientTop;
      xs.push(ox, ox + q.width / 2, ox + q.width); ys.push(oy, oy + q.height / 2, oy + q.height);
    });
    var cur = { x: x0, y: y0 };
    function snap(v, size, list) {
      var best = null;
      [0, size / 2, size].forEach(function (off) {
        list.forEach(function (t) { var dlt = t - (v + off); if (Math.abs(dlt) <= SNAP && (!best || Math.abs(dlt) < Math.abs(best.d))) best = { d: dlt, at: t }; });
      });
      return best;
    }
    function move(m) {
      var dx = m.clientX - sx, dy = m.clientY - sy;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 3) return;
      moved = true;
      var nx = x0 + dx, ny = y0 + dy;
      var lines = [];
      if (!m.altKey) {
        var bx = snap(nx, r.width, xs); if (bx) { nx += bx.d; lines.push({ v: true, at: bx.at }); }
        var by = snap(ny, r.height, ys); if (by) { ny += by.d; lines.push({ v: false, at: by.at }); }
      }
      cur = { x: nx, y: ny };
      el.style.setProperty('left', nx + 'px', 'important');
      el.style.setProperty('top', ny + 'px', 'important');
      drawGuides(lines, pel.getBoundingClientRect());
    }
    function up() {
      d.removeEventListener('mousemove', move, true);
      d.removeEventListener('mouseup', up, true);
      guideLayer.innerHTML = '';
      el.style.removeProperty('left'); el.style.removeProperty('top');
      if (!moved) return;
      editor.select(c);
      editor.StyleManager.addStyleTargets({
        position: 'absolute',
        left: Math.round(cur.x / W * 1000) / 10 + '%',
        top: Math.round(cur.y) + 'px'
      }, {});
    }
    d.addEventListener('mousemove', move, true);
    d.addEventListener('mouseup', up, true);
  }
  function bindFrame() {
    var d = fdoc(); if (!d || d.__p2) return;
    d.__p2 = true;
    d.addEventListener('mousedown', function (e) {
      if (rteOn || e.button !== 0 || document.body.classList.contains('pe-previewing')) return;
      if (document.querySelector('.p1-tools [data-mode="text"].on')) return;
      var c = editor.getSelected();
      if (!c || !freeParent(c)) return;
      var el = c.getEl();
      if (!el || !(e.target === el || el.contains(e.target))) return;
      e.preventDefault(); e.stopPropagation();
      startDrag(c, e);
    }, true);
  }
  editor.on('canvas:frame:load', bindFrame);
  setTimeout(bindFrame, 1500);

  // ---- resize (GrapesJS handles): keep it on this screen only + width in %
  var snapBase = null;
  editor.on('component:selected', function (c) {
    if (c && freeParent(c) && Array.isArray(c.get('toolbar'))) {
      c.set('toolbar', c.get('toolbar').filter(function (t) { return t.command !== 'tlb-move' && t.command !== 'gb-up' && t.command !== 'gb-down'; }));
    }
  });
  editor.on('component:selected', function (c) { snapBase = c && freeParent(c) ? { c: c, style: Object.assign({}, c.getStyle()) } : null; });
  editor.on('component:resize:start', function () { var c = editor.getSelected(); if (c && freeParent(c)) snapBase = { c: c, style: Object.assign({}, c.getStyle()) }; });
  editor.on('component:resize:end', function () {
    var c = editor.getSelected(); if (!c || !freeParent(c) || !snapBase || snapBase.c !== c) return;
    setTimeout(function () {
      var el = c.getEl(), pel = freeParent(c).getEl(); if (!el || !pel) return;
      var W = pel.clientWidth || 1;
      var r = el.getBoundingClientRect(), pr = pel.getBoundingClientRect();
      var out = {
        position: 'absolute',
        left: Math.round((r.left - pr.left - pel.clientLeft) / W * 1000) / 10 + '%',
        top: Math.round(r.top - pr.top - pel.clientTop) + 'px',
        width: Math.round(r.width / W * 1000) / 10 + '%'
      };
      if (c.is('image') || (c.getStyle() || {}).height) out.height = Math.round(r.height) + 'px';
      var dev = editor.getDevice();
      if (dev && dev !== 'Desktop') c.setStyle(snapBase.style); // put PC back
      editor.select(c);
      editor.StyleManager.addStyleTargets(out, {});
      snapBase = { c: c, style: Object.assign({}, c.getStyle()) };
    }, 0);
  });

  // ---- blocks
  var bm = editor.BlockManager;
  var cat = '자유 배치';
  bm.add('free-section', { label: '자유 배치 섹션', category: cat, content:
    '<section class="gb-free" data-gb-free="1" data-gb-stack="1" style="position:relative;overflow:hidden;min-height:560px;background:var(--od-soft);">' +
      '<span class="eyebrow" style="position:absolute;left:8%;top:72px;color:var(--brass);">FREE LAYOUT</span>' +
      '<h2 style="position:absolute;left:8%;top:104px;width:46%;margin:0;font-size:46px;line-height:1.15;color:var(--khaki);">자유롭게<br>꾸며 보세요</h2>' +
      '<p style="position:absolute;left:8%;top:250px;width:38%;margin:0;color:var(--olive-text);">요소를 클릭한 뒤 끌면 아무 데나 놓을 수 있어요. 모서리 손잡이로 크기를 바꿔요.</p>' +
      '<a href="#blends" class="btn btn-brass" style="position:absolute;left:8%;top:350px;">Shop Now</a>' +
      '<img src="' + IMG + '" alt="" style="position:absolute;left:56%;top:60px;width:34%;height:420px;object-fit:cover;border-radius:14px;">' +
      '<div class="gb-sticker" style="position:absolute;left:50%;top:380px;">NEW</div>' +
    '</section>' });
  bm.add('free-sticker', { label: '스티커 배지', category: cat, content: '<div class="gb-sticker">NEW</div>' });
  bm.add('free-circle', { label: '원 도형', category: cat, content: '<div class="gb-shape" style="width:140px;height:140px;border-radius:50%;background:var(--brass);opacity:.85;"></div>' });
  bm.add('free-rect', { label: '네모 도형', category: cat, content: '<div class="gb-shape" style="width:220px;height:120px;border-radius:12px;background:var(--surface);border:1px solid var(--sand-line);"></div>' });
  bm.add('free-text', { label: '글상자', category: cat, content: '<p style="width:30%;margin:0;">글을 입력하세요</p>' });
  bm.add('free-image', { label: '사진', category: cat, activate: true, content: { type: 'image', style: { width: '30%', 'border-radius': '12px' } } });

  // ---- design panel extras (runs after p1 renders its panel)
  function extras() {
    var panel = document.querySelector('.p1-panel');
    if (!panel) return;
    var c = editor.getSelected();
    if (!c) return;
    var sec = null;
    if (isFree(c)) {
      sec = document.createElement('div');
      sec.className = 'p1-sec p2-sec';
      var stack = !!c.getAttributes()['data-gb-stack'];
      sec.innerHTML = '<div class="p1-sec-h">자유 배치 섹션</div>' +
        '<label class="p2-check"><input type="checkbox"' + (stack ? ' checked' : '') + '> 휴대폰에서는 위에서 아래로 쌓기 (추천)</label>' +
        '<p class="p2-note">' + (stack ? '휴대폰에서는 요소들이 차례로 쌓여서 깨지지 않아요. 휴대폰 배치를 직접 잡고 싶으면 체크를 끄고 <b>모바일</b> 화면에서 옮기세요.'
          : '휴대폰 배치를 직접 잡는 중이에요. 위 <b>모바일</b> 버튼을 누르고 요소를 옮기면 휴대폰에만 적용돼요.') + '</p>';
      sec.querySelector('input').onchange = function (e) {
        if (e.target.checked) c.addAttributes({ 'data-gb-stack': '1' }); else c.removeAttributes('data-gb-stack');
        editor.select(c); extras();
      };
    } else if (freeParent(c)) {
      sec = document.createElement('div');
      sec.className = 'p1-sec p2-sec';
      sec.innerHTML = '<div class="p1-sec-h">자유 배치 · 순서</div>' +
        '<div class="p2-order"><button type="button" data-z="top" title="맨 앞으로">⤒ 맨 앞</button><button type="button" data-z="up">↑ 앞으로</button>' +
        '<button type="button" data-z="down">↓ 뒤로</button><button type="button" data-z="bottom" title="맨 뒤로">⤓ 맨 뒤</button></div>' +
        '<p class="p2-note">요소를 클릭한 뒤 끌면 옮겨져요. 다른 요소와 줄이 맞으면 안내선이 나와요. 방향키로 1px, Shift+방향키로 10px씩 움직여요.</p>';
      sec.querySelectorAll('[data-z]').forEach(function (b) {
        b.onclick = function () {
          var sibs = freeParent(c).components().filter(function (x) { return x.get('type') !== 'textnode'; });
          var zs = sibs.map(function (x) { return parseInt((x.getStyle() || {})['z-index'], 10) || 0; });
          var mine = parseInt((c.getStyle() || {})['z-index'], 10) || 0;
          var z = { top: Math.max.apply(null, zs) + 1, bottom: Math.min.apply(null, zs) - 1, up: mine + 1, down: mine - 1 }[b.dataset.z];
          c.addStyle({ 'z-index': String(z) });
        };
      });
    }
    var old = panel.querySelector('.p2-sec'); if (old) old.remove();
    if (sec) {
      var title = panel.querySelector('.p1-title');
      if (title && title.nextSibling) panel.insertBefore(sec, title.nextSibling); else panel.appendChild(sec);
    }
  }
  editor.on('component:selected', function () { setTimeout(extras, 0); });
  editor.on('change:device', function () { setTimeout(extras, 50); });

  // ---- nudge with arrow keys
  function nudge(e) {
    var t = e.target;
    if (rteOn || (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) return;
    var k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!k) return;
    var c = editor.getSelected(); if (!c || !freeParent(c)) return;
    e.preventDefault();
    var step = e.shiftKey ? 10 : 1;
    var el = c.getEl(); var fp = freeParent(c).getEl(); if (!el || !fp) return;
    var W = fp.clientWidth || 1;
    var r = el.getBoundingClientRect(), pr = fp.getBoundingClientRect();
    editor.StyleManager.addStyleTargets({
      position: 'absolute',
      left: Math.round((r.left - pr.left - fp.clientLeft + k[0] * step) / W * 1000) / 10 + '%',
      top: Math.round(r.top - pr.top - fp.clientTop + k[1] * step) + 'px'
    }, {});
  }
  document.addEventListener('keydown', nudge, true);
  editor.on('canvas:frame:load', function () { var d = fdoc(); if (d && !d.__p2k) { d.__p2k = true; d.addEventListener('keydown', nudge, true); } });

  G.p2 = { prepAll: prepAll };
})();
