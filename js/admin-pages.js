// GADELO — admin-pages.html: drag-and-drop page editor (4단계, 2026-12-20).
//
// How it works
//   1. Same admin login as admin.html — the token admin.js stores in
//      localStorage is sent as "Authorization: Bearer <token>".
//   2. The Worker (/admin/pages/*) reads/writes the site's .html files in the
//      GitHub repo. Each save = one commit → GitHub Pages redeploys in ~1 min.
//   3. Existing pages are NEVER edited wholesale. Only the parts wrapped in
//        <!-- gb:region NAME | 이름 -->  …  <!-- /gb:region NAME -->
//      are opened in the editor; everything else in the file (scripts,
//      product grid, cart, checkout) is copied through byte-for-byte.
//   4. A region's styling is saved as a <style data-gb-region="NAME"> block
//      inside the region itself, so the next edit picks it up again.
//   5. Images go to the Worker's existing /admin/images (same as the
//      Products tab), so photos don't bloat the Git repo.
//
// To make another section editable later: wrap it in the two marker
// comments above (a section that has no JS hooked into it).
(function () {
  'use strict';

  var API_BASE = 'https://divine-recipe-157e.gadelo.workers.dev';
  var TOKEN_KEY = 'gadelo_admin_token';
  var SITE = location.origin + location.pathname.replace(/[^/]*$/, ''); // e.g. https://www.gadelocoffeeroasters.com/
  var GJS_VERSION_CSS = new URL('css/style.css?v=20261208', SITE).href;
  var FONTS_CSS = 'https://fonts.googleapis.com/css2?family=Black+Ops+One&family=Black+Han+Sans&family=Noto+Serif+KR:wght@400;700&family=PT+Serif:ital,wght@0,400;0,700;1,400&family=Space+Mono:wght@400;700&display=swap';
  var REGION_RE = /<!-- gb:region ([a-z0-9-]+)(?: \| ([^>]*?))? -->\n?([\s\S]*?)\n?<!-- \/gb:region \1 -->/g;

  var $ = function (id) { return document.getElementById(id); };

  // ---------------------------------------------------------------- auth/api
  function token() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  }
  function goLogin() {
    location.href = 'admin.html';
  }
  if (!token()) { goLogin(); return; }

  async function api(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({ Authorization: 'Bearer ' + token() }, opts.headers || {});
    var res = await fetch(API_BASE + path, opts);
    if (res.status === 401) {
      alert('로그인이 만료됐어요. 관리자 화면에서 다시 로그인해 주세요.');
      goLogin();
      throw new Error('unauthorized');
    }
    var data = {};
    try { data = await res.json(); } catch (e) { data = {}; }
    if (!res.ok) throw new Error(data.message || data.error || ('요청 실패 (' + res.status + ')'));
    return data;
  }

  // ---------------------------------------------------------------- toast
  var toastTimer;
  function toast(msg, kind, ms) {
    var t = $('peToast');
    t.textContent = msg;
    t.className = 'pe-toast ' + (kind || '');
    t.hidden = false;
    clearTimeout(toastTimer);
    if (ms !== 0) toastTimer = setTimeout(function () { t.hidden = true; }, ms || 3500);
  }

  // ---------------------------------------------------------------- url helpers
  // In the editor iframe, relative paths (images/x.jpg) would resolve
  // against the wrong place — make them absolute while editing, and put
  // them back to relative on save so the file looks the same as before.
  var SKIP_URL = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\{)/i;
  function absolutize(str) {
    return String(str || '')
      .replace(/\b(src|href|poster)="([^"]*)"/g, function (m, attr, v) {
        return SKIP_URL.test(v) || v === '' ? m : attr + '="' + new URL(v, SITE).href + '"';
      })
      .replace(/url\((['"]?)([^'")]+)\1\)/g, function (m, q, v) {
        return SKIP_URL.test(v) ? m : 'url(' + q + new URL(v, SITE).href + q + ')';
      });
  }
  function relativize(str) {
    return String(str || '').split(SITE).join('');
  }

  // ---------------------------------------------------------------- regions
  function parseRegions(content) {
    var out = [];
    var m;
    REGION_RE.lastIndex = 0;
    while ((m = REGION_RE.exec(content))) {
      out.push({ name: m[1], label: (m[2] || m[1]).trim(), inner: m[3] });
    }
    return out;
  }
  function splitStyle(inner) {
    var m = String(inner).match(/^\s*<style data-gb-region="[^"]*">\n?([\s\S]*?)\n?<\/style>\n?/);
    if (!m) return { css: '', html: inner };
    return { css: m[1], html: inner.slice(m[0].length) };
  }
  function composeRegion(name, label, css, html) {
    return '<!-- gb:region ' + name + ' | ' + label + ' -->\n' +
      (css.trim() ? '<style data-gb-region="' + name + '">\n' + css.trim() + '\n</style>\n' : '') +
      html.trim() + '\n<!-- /gb:region ' + name + ' -->';
  }

  // ---------------------------------------------------------------- state
  // 2026-12-20 (P0): the whole page is shown in one canvas. Each
  // <!-- gb:region --> becomes a <div data-gb-region> wrapper inside the
  // canvas; everything outside the wrappers is shown but locked (🔒) and is
  // never written back — saving still replaces only the regions that changed.
  var state = {
    path: '',
    sha: null,       // null → brand-new page not saved yet
    content: '',
    regions: [],     // [{name, label}] in page order
    baseline: {},    // name → JSON of {html, css} right after load
    loading: false
  };
  var FX = window.GadeloFx || null; // 테마·효과 panels (js/admin-pages-fx.js)
  var changedCache = [];
  var previewing = false;
  function changedRegions() { return changedCache; }
  function dirty() { return changedCache.length > 0 || !!(FX && FX.isDirty()); }
  function refreshSaveBtn() {
    $('peSave').disabled = !state.path || state.loading;
    var n = changedCache.length + (FX && FX.isDirty() ? 1 : 0);
    $('peSave').textContent = state.sha === null ? '저장하고 사이트에 올리기 (새 페이지)'
      : n ? '저장하고 사이트에 올리기 (수정 ' + n + '곳)' : '저장하고 사이트에 올리기';
  }

  // ---------------------------------------------------------------- editor
  var blocks = window.GadeloPageBlocks ? window.GadeloPageBlocks() : [];
  var editor = grapesjs.init({
    container: '#peEditor',
    height: '100%',
    width: 'auto',
    fromElement: false,
    storageManager: false,
    undoManager: { trackSelection: false },
    canvas: {
      styles: [FONTS_CSS, GJS_VERSION_CSS].concat(FX ? FX.canvasStyles(SITE) : []),
      scripts: FX ? FX.canvasScripts(SITE) : []
    },
    protectedCss: '',
    panels: { defaults: [] },
    assetManager: { upload: 'worker', uploadFile: uploadFile, autoAdd: true },
    blockManager: { appendTo: '#peBlocks', blocks: defaultBlocks() },
    selectorManager: { componentFirst: true },
    styleManager: { appendTo: '#peStyles' },
    traitManager: { appendTo: '#peTraits' },
    layerManager: { appendTo: '#peLayers' },
    deviceManager: {
      devices: [
        { id: 'Desktop', name: 'Desktop', width: '' },
        { id: 'Tablet', name: 'Tablet', width: '820px', widthMedia: '992px' },
        { id: 'Mobile', name: 'Mobile', width: '390px', widthMedia: '600px' }
      ]
    },
    i18n: {
      locale: 'ko', detectLocale: false, localeFallback: 'en',
      messages: { ko: {
        styleManager: {
          empty: '고칠 요소를 화면에서 클릭하세요',
          sectors: { general: '배치', layout: '레이아웃', typography: '글자', decorations: '꾸미기', extra: '기타', flex: '정렬(Flex)', dimension: '크기·여백' },
          properties: {
            display: '표시 방식', position: '위치 방식', width: '너비', height: '높이', 'max-width': '최대 너비', 'min-height': '최소 높이',
            margin: '바깥 여백', padding: '안쪽 여백', 'font-family': '글꼴', 'font-size': '글자 크기', 'font-weight': '굵기',
            'letter-spacing': '자간', color: '글자 색', 'line-height': '줄 간격', 'text-align': '정렬', 'background-color': '배경 색',
            'border-radius': '모서리 둥글기', border: '테두리', 'box-shadow': '그림자', background: '배경 이미지', opacity: '투명도'
          }
        },
        traitManager: { empty: '고칠 요소를 화면에서 클릭하세요', label: '요소 설정' },
        assetManager: { addButton: '주소로 추가', inputPlh: '이미지 주소 붙여넣기', modalTitle: '이미지 선택', uploadTitle: '여기로 사진을 끌어 놓거나 클릭해서 올리세요' },
        layerManager: { layers: '레이어' }
      } }
    }
  });

  if (FX) FX.init({ editor: editor, toast: toast, onChange: function () { refreshSaveBtn(); } });

  // <video> elements (hero film, story clip) carry autoplay/muted/loop/
  // playsinline + <source> children that GrapesJS's own video type would
  // simplify away — keep them exactly as written, just not editable here.
  editor.DomComponents.addType('gb-raw-video', {
    isComponent: function (el) {
      return el.tagName === 'VIDEO' ? { type: 'gb-raw-video', rawHtml: el.outerHTML } : false;
    },
    model: {
      defaults: { tagName: 'div', droppable: false, editable: false, copyable: false, components: [], traits: [] },
      toHTML: function () { return this.get('rawHtml') || ''; }
    },
    view: {
      onRender: function () {
        this.el.innerHTML = this.model.get('rawHtml') || '';
        this.el.style.pointerEvents = 'none';
        var v = this.el.querySelector('video');
        if (v) { v.style.width = '100%'; v.style.height = '100%'; v.style.objectFit = 'cover'; }
      }
    }
  });

  // Image upload → the Worker's /admin/images (resized client-side first,
  // same as the Products tab).
  function resizeImage(file, maxSide) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        var c = document.createElement('canvas');
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        c.toBlob(function (b) {
          if (b && b.type === 'image/webp') return resolve(b);
          c.toBlob(function (j) { j ? resolve(j) : reject(new Error('이미지 변환 실패')); }, 'image/jpeg', 0.85);
        }, 'image/webp', 0.85);
        URL.revokeObjectURL(img.src);
      };
      img.onerror = function () { reject(new Error('이미지를 읽을 수 없어요')); };
      img.src = URL.createObjectURL(file);
    });
  }
  async function uploadFile(e) {
    var files = (e.dataTransfer ? e.dataTransfer.files : e.target.files) || [];
    for (var i = 0; i < files.length; i++) {
      try {
        toast('사진 올리는 중…', '', 0);
        var blob = await resizeImage(files[i], 1800);
        var data = await api('/admin/images', { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob });
        editor.AssetManager.add({ src: data.url });
        var sel = editor.getSelected();
        if (sel && sel.is('image')) sel.set('src', data.url);
        toast('사진을 올렸어요', 'ok');
      } catch (err) {
        if (err.message !== 'unauthorized') toast('사진 올리기 실패: ' + err.message, 'error', 6000);
      }
    }
  }


  // ---------------------------------------------------------------- whole-page canvas
  function regionComps() {
    return editor.getWrapper().find('[data-gb-region]');
  }
  function regionOut(rc) {
    return {
      html: relativize(rc.getInnerHTML()),
      css: relativize(editor.getCss({ component: rc, avoidProtected: true }) || '')
    };
  }
  var dirtyTimer;
  function scheduleDirtyCheck() {
    clearTimeout(dirtyTimer);
    dirtyTimer = setTimeout(function () {
      changedCache = regionComps().filter(function (rc) {
        var name = rc.getAttributes()['data-gb-region'];
        return JSON.stringify(regionOut(rc)) !== state.baseline[name];
      }).map(function (rc) { return rc.getAttributes()['data-gb-region']; });
      refreshSaveBtn();
      fillRegionSelect();
    }, 250);
  }

  var LOCK_FLAGS = { selectable: false, hoverable: false, highlightable: false, editable: false, draggable: false,
    droppable: false, removable: false, copyable: false, badgable: false, stylable: false };
  function lockLabel(c) {
    var tag = (c.get('tagName') || '').toLowerCase();
    var id = c.getId ? c.getId() : '';
    var attrs = c.getAttributes();
    if (tag === 'header' || tag === 'nav') return '메뉴·로고 (모든 페이지 공통) — 여기서는 못 고쳐요';
    if (tag === 'footer') return '하단 정보 (모든 페이지 공통) — 여기서는 못 고쳐요';
    if (attrs.id === 'blends') return '상품 목록 — 관리자 상품 탭에서 고쳐요';
    if (/announce|ticker|utility/.test((attrs['class'] || '') + id)) return '알림 띠 — 여기서는 못 고쳐요';
    return '자동으로 움직이는 영역 — 여기서는 못 고쳐요';
  }
  // Lock everything that isn't inside a region. Containers that hold a region
  // stay in the layer list but can't be selected or dropped into directly.
  function lockOutside(parent) {
    parent.components().forEach(function (c) {
      var attrs = c.getAttributes();
      if (attrs['data-gb-region']) {
        c.set({ selectable: false, hoverable: false, highlightable: false, draggable: false, removable: false,
          copyable: false, badgable: false, stylable: false, droppable: true, layerable: true });
        return;
      }
      var type = c.get('type');
      if (type === 'textnode' || type === 'comment') { c.set(Object.assign({}, LOCK_FLAGS, { layerable: false })); return; }
      var holdsRegion = c.find('[data-gb-region]').length > 0;
      c.set(Object.assign({}, LOCK_FLAGS, { layerable: holdsRegion }));
      if (holdsRegion) { lockOutside(c); return; }
      c.onAll(function (d) { if (d !== c) d.set(Object.assign({}, LOCK_FLAGS, { layerable: false })); });
      var tag = (c.get('tagName') || '').toLowerCase();
      if (tag && tag !== 'br' && tag !== 'aside') {
        c.addAttributes({ 'data-gb-lock': lockLabel(c) });
      }
    });
  }

  var CANVAS_CSS = [
    ':where([data-gb-lock]){position:relative;}',
    '[data-gb-lock]:hover{outline:2px dashed rgba(140,140,140,.85);outline-offset:-2px;cursor:not-allowed;}',
    '[data-gb-lock]::before{content:"🔒 " attr(data-gb-lock);position:absolute;top:10px;right:10px;z-index:9999;background:rgba(20,20,20,.82);color:#fff;',
    '  font:600 12px/1.2 "Noto Sans KR",sans-serif;padding:7px 11px;border-radius:999px;opacity:0;transition:opacity .15s;pointer-events:none;white-space:nowrap;}',
    '[data-gb-lock]:hover::before{opacity:1;}',
    'header[data-gb-lock]::before{top:auto;bottom:-34px;}'
  ].join('\n');
  function paintCanvasExtras() {
    var d = editor.Canvas.getDocument();
    if (!d || !d.head) return;
    var s = d.getElementById('pe-canvas-css');
    if (!s) { s = d.createElement('style'); s.id = 'pe-canvas-css'; d.head.appendChild(s); }
    s.textContent = CANVAS_CSS;
    bindPlusButton(d);
  }
  editor.on('canvas:frame:load', paintCanvasExtras);

  function bodyOf(content) {
    var m = String(content).match(/<body[^>]*>([\s\S]*)<\/body>/i);
    return m ? m[1] : String(content);
  }
  function loadPageIntoEditor(content) {
    var css = [];
    state.regions = [];
    var body = bodyOf(content)
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, '');
    REGION_RE.lastIndex = 0;
    body = body.replace(REGION_RE, function (m, name, label, inner) {
      var sp = splitStyle(inner);
      css.push(sp.css);
      label = (label || name).trim();
      state.regions.push({ name: name, label: label });
      return '<div data-gb-region="' + name + '" data-gb-label="' + label.replace(/"/g, '&quot;') + '">' + sp.html + '</div>';
    });
    editor.select(null);
    editor.setStyle(absolutize(css.join('\n')));
    editor.setComponents(absolutize(body));
    editor.getWrapper().set({ droppable: false, selectable: false, hoverable: false });
    lockOutside(editor.getWrapper());
    editor.UndoManager.clear();
    state.baseline = {};
    regionComps().forEach(function (rc) {
      state.baseline[rc.getAttributes()['data-gb-region']] = JSON.stringify(regionOut(rc));
    });
    changedCache = [];
    paintCanvasExtras();
    if (FX) FX.afterRegionLoad();
    refreshSaveBtn();
    fillRegionSelect();
  }
  editor.on('update', scheduleDirtyCheck);

  // ---- floating toolbar: 위로 / 아래로 / 복제 / 삭제 / 바깥 선택
  function movable(c) { return c && c.get('draggable') !== false && c.parent(); }
  editor.Commands.add('gb-up', function (ed) {
    var c = ed.getSelected(); if (!movable(c)) return;
    var coll = c.parent().components(); var i = coll.indexOf(c);
    if (i <= 0) return;
    coll.remove(c, { temporary: true }); coll.add(c, { at: i - 1 }); ed.select(c);
  });
  editor.Commands.add('gb-down', function (ed) {
    var c = ed.getSelected(); if (!movable(c)) return;
    var coll = c.parent().components(); var i = coll.indexOf(c);
    if (i >= coll.length - 1) return;
    coll.remove(c, { temporary: true }); coll.add(c, { at: i + 1 }); ed.select(c);
  });
  editor.Commands.add('gb-parent', function (ed) {
    var c = ed.getSelected(); var p = c && c.parent();
    if (p && p.get('selectable') !== false) ed.select(p);
  });
  var TOOLBAR = [
    { label: '⤴', command: 'gb-parent', attributes: { title: '바깥 요소 선택' } },
    { label: '↑', command: 'gb-up', attributes: { title: '위로' } },
    { label: '↓', command: 'gb-down', attributes: { title: '아래로' } },
    { label: '✥', command: 'tlb-move', attributes: { title: '끌어서 옮기기' } },
    { label: '⧉', command: 'tlb-clone', attributes: { title: '복제 (Cmd+D)' } },
    { label: '🗑', command: 'tlb-delete', attributes: { title: '삭제 (Delete)' } }
  ];
  editor.on('component:selected', function (c) {
    if (c && c.get('selectable') !== false) c.set('toolbar', TOOLBAR);
  });
  editor.Keymaps.add('gb:duplicate', '⌘+d, ctrl+d', function (ed) {
    var c = ed.getSelected();
    if (c && c.get('copyable') !== false) ed.runCommand('tlb-clone');
  }, { prevent: true });

  // ---- "＋" between sections: hover a section → button on its bottom edge
  var plusBtn = document.createElement('button');
  plusBtn.type = 'button';
  plusBtn.className = 'pe-plus';
  plusBtn.textContent = '＋ 여기에 섹션 추가';
  plusBtn.hidden = true;
  var plusMenu = document.createElement('div');
  plusMenu.className = 'pe-plus-menu';
  plusMenu.hidden = true;
  document.addEventListener('DOMContentLoaded', function () {});
  function canvasHost() { return document.querySelector('.pe-canvas'); }
  var plusTarget = null; // {comp, el}
  function compForEl(el) {
    var hit = null;
    regionComps().forEach(function (rc) {
      rc.components().forEach(function (c) { if (c.getEl && c.getEl() === el) hit = c; });
    });
    return hit;
  }
  function bindPlusButton(d) {
    var host = canvasHost();
    if (!host) return;
    if (!plusBtn.parentNode) { host.appendChild(plusBtn); host.appendChild(plusMenu); }
    if (d.__pePlusBound) return;
    d.__pePlusBound = true;
    d.addEventListener('mousemove', function (e) {
      if (previewing) return;
      var t = e.target && e.target.closest ? e.target.closest('[data-gb-region] > *') : null;
      if (!t) return;
      var comp = compForEl(t);
      if (!comp) return;
      var frame = editor.Canvas.getFrameEl();
      var fr = frame.getBoundingClientRect();
      var hr = host.getBoundingClientRect();
      var r = t.getBoundingClientRect();
      var y = fr.top - hr.top + r.bottom;
      if (y < 0 || y > hr.height) { plusBtn.hidden = true; return; }
      plusTarget = { comp: comp };
      plusBtn.style.top = (y - 14) + 'px';
      plusBtn.style.left = (fr.left - hr.left + r.left + r.width / 2) + 'px';
      plusBtn.hidden = false;
    });
    d.addEventListener('scroll', function () { plusBtn.hidden = true; plusMenu.hidden = true; }, true);
  }
  plusBtn.addEventListener('click', function () {
    if (!plusTarget) return;
    var cats = ['GADELO 섹션', '자유 배치', '연출', '레이아웃', '기본'];
    var groups = {};
    editor.BlockManager.getAll().forEach(function (b) {
      var cat = b.get('category'); cat = cat && (cat.get ? cat.get('label') : cat.label || cat);
      (groups[cat] = groups[cat] || []).push(b);
    });
    plusMenu.innerHTML = '<div class="pe-plus-head">이 섹션 아래에 넣기<button type="button" data-x>✕</button></div>' +
      cats.filter(function (c) { return groups[c]; }).map(function (c) {
        return '<div class="pe-plus-cat">' + c + '</div><div class="pe-plus-grid">' +
          groups[c].map(function (b) { return '<button type="button" data-block="' + b.getId() + '">' + b.get('label') + '</button>'; }).join('') + '</div>';
      }).join('');
    plusMenu.style.top = plusBtn.style.top;
    plusMenu.style.left = plusBtn.style.left;
    plusMenu.hidden = false;
  });
  plusMenu.addEventListener('click', function (e) {
    if (e.target.hasAttribute('data-x')) { plusMenu.hidden = true; return; }
    var id = e.target.getAttribute('data-block');
    if (!id || !plusTarget) return;
    var b = editor.BlockManager.get(id);
    var coll = plusTarget.comp.parent().components();
    var at = coll.indexOf(plusTarget.comp) + 1;
    var added = coll.add(b.get('content'), { at: at });
    plusMenu.hidden = true; plusBtn.hidden = true;
    var first = Array.isArray(added) ? added[0] : added;
    if (first) { editor.select(first); var el = first.getEl(); if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  });

  // ---------------------------------------------------------------- page flow
  async function loadPageList() {
    try {
      var data = await api('/admin/pages');
      var sel = $('pePage');
      sel.innerHTML = '<option value="">— 페이지 선택 —</option>';
      data.pages.forEach(function (p) {
        var o = document.createElement('option');
        o.value = p.path;
        o.textContent = p.path + (p.editable ? '' : ' (편집 불가)');
        o.disabled = !p.editable;
        sel.appendChild(o);
      });
      var want = new URLSearchParams(location.search).get('page') || 'index.html';
      if (data.pages.some(function (p) { return p.path === want && p.editable; })) {
        sel.value = want;
        await openPage(want);
      }
    } catch (err) {
      if (err.message !== 'unauthorized') toast(err.message, 'error', 0);
    }
  }

  async function openPage(path) {
    if (dirty() && !confirm('저장하지 않은 수정이 있어요. 버리고 다른 페이지를 열까요?')) {
      $('pePage').value = state.path;
      return;
    }
    state.loading = true; refreshSaveBtn();
    toast('페이지 불러오는 중…', '', 0);
    try {
      var data = await api('/admin/pages/file?path=' + encodeURIComponent(path));
      state.path = path;
      state.sha = data.sha;
      state.content = data.content;
      if (FX) FX.loadPage(data.content);
      $('peView').href = path;
      loadPageIntoEditor(data.content);
      $('peHint').innerHTML = state.regions.length
        ? '<b>' + path + '</b> — 페이지 전체가 보여요. 클릭해서 고르고, 글자는 <b>더블클릭</b>. 섹션에 마우스를 올리면 아래에 <b>＋</b>가 나와요. 🔒 표시된 곳(메뉴·상품 목록·하단)은 여기서 못 고쳐요.'
        : '<b>' + path + '</b>에는 아직 고칠 수 있게 열린 곳이 없어요. (클로드에게 "이 페이지 편집 열어줘"라고 하면 돼요)';
      toast('불러왔어요', 'ok', 1500);
    } catch (err) {
      if (err.message !== 'unauthorized') toast(err.message, 'error', 6000);
    } finally {
      state.loading = false; refreshSaveBtn();
    }
  }

  // "바로가기": jump the canvas to a region (the old one-region-at-a-time picker)
  function fillRegionSelect() {
    var sel = $('peRegion');
    var cur = sel.value;
    sel.innerHTML = '<option value="">바로가기…</option>';
    state.regions.forEach(function (r) {
      var o = document.createElement('option');
      o.value = r.name;
      o.textContent = r.label + (changedCache.indexOf(r.name) >= 0 ? ' • 수정됨' : '');
      sel.appendChild(o);
    });
    sel.disabled = state.regions.length === 0;
    sel.value = cur && state.regions.some(function (r) { return r.name === cur; }) ? cur : '';
  }
  function jumpTo(name) {
    var rc = regionComps().find(function (c) { return c.getAttributes()['data-gb-region'] === name; });
    var el = rc && rc.getEl();
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function composeContent() {
    var content = state.content;
    var changed = 0;
    regionComps().forEach(function (rc) {
      var name = rc.getAttributes()['data-gb-region'];
      var o = regionOut(rc);
      if (JSON.stringify(o) === state.baseline[name]) return;
      var r = state.regions.find(function (x) { return x.name === name; }) || { label: name };
      var re = new RegExp('<!-- gb:region ' + name + '(?: \\| [^>]*?)? -->\\n?[\\s\\S]*?\\n?<!-- \\/gb:region ' + name + ' -->');
      content = content.replace(re, function () { return composeRegion(name, r.label, o.css, o.html); });
      changed++;
    });
    if (FX) content = FX.apply(content, changed > 0);
    return content;
  }

  async function save() {
    if (!state.path) return;
    clearTimeout(dirtyTimer);
    var content = composeContent();
    if (state.sha !== null && content === state.content) {
      toast('바뀐 내용이 없어요', '', 2000);
      return;
    }
    var target = state.path === 'index.html' ? '첫 화면' : state.path;
    if (!confirm(target + '을(를) 실제 사이트에 올립니다. 1~2분 뒤 반영돼요. 계속할까요?')) return;
    state.loading = true; refreshSaveBtn();
    toast('저장 중…', '', 0);
    var names = regionComps().filter(function (rc) {
      var n = rc.getAttributes()['data-gb-region'];
      return JSON.stringify(regionOut(rc)) !== state.baseline[n];
    }).map(function (rc) { return rc.getAttributes()['data-gb-region']; });
    try {
      var res = await api('/admin/pages/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: state.path,
          content: content,
          sha: state.sha || undefined,
          message: '관리자 페이지 편집: ' + state.path + ' (' + names.concat(FX && FX.isDirty() ? ['테마'] : []).join(', ') + ')'
        })
      });
      state.sha = res.sha;
      state.content = content;
      regionComps().forEach(function (rc) {
        state.baseline[rc.getAttributes()['data-gb-region']] = JSON.stringify(regionOut(rc));
      });
      changedCache = [];
      if (FX) FX.saved();
      fillRegionSelect();
      toast('저장했어요! 1~2분 뒤 사이트에 반영돼요.', 'ok', 7000);
      var opt = Array.prototype.find.call($('pePage').options, function (o) { return o.value === state.path; });
      if (!opt) { loadPageList(); }
    } catch (err) {
      if (err.message !== 'unauthorized') toast('저장 실패: ' + err.message, 'error', 9000);
    } finally {
      state.loading = false; refreshSaveBtn();
    }
  }

  async function newPage() {
    if (dirty() && !confirm('저장하지 않은 수정이 있어요. 버리고 새 페이지를 만들까요?')) return;
    var name = prompt('새 페이지 주소 (영문 소문자·숫자·하이픈)\n예: christmas → gadelocoffeeroasters.com/christmas.html');
    if (!name) return;
    name = name.trim().toLowerCase().replace(/\.html$/, '').replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    if (!name) return;
    var path = name + '.html';
    var title = prompt('페이지 제목 (브라우저 탭·검색에 보이는 이름)', 'GADELO Coffee Roasters') || 'GADELO Coffee Roasters';
    toast('새 페이지 준비 중…', '', 0);
    try {
      // Same header/footer/cart/scripts as contact.html — only the middle
      // becomes one editable region.
      var tpl = (await api('/admin/pages/file?path=contact.html')).content;
      var headEnd = tpl.indexOf('</header>');
      var footStart = tpl.indexOf('<footer');
      if (headEnd < 0 || footStart < 0) throw new Error('기본 틀(contact.html)을 읽지 못했어요');
      var esc = function (s) { return s.replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
      var top = tpl.slice(0, headEnd + '</header>'.length)
        .replace(/<title>[\s\S]*?<\/title>/, '<title>' + esc(title) + '</title>')
        .replace(/<meta name="description"[^>]*>\n?/, '')
        .replace(/<link rel="canonical"[^>]*>\n?/, '')
        .replace(/<meta property="og:(title|description|url)"[^>]*>\n?/g, '');
      var body =
        '\n\n<main>\n' +
        composeRegion('main', '본문', '',
          '<section class="statement"><div class="wrap"><span class="eyebrow" style="color:var(--brass);">GADELO</span>' +
          '<h2>' + esc(title) + '</h2><p>여기에 내용을 입력하세요. 섹션에 마우스를 올리면 아래에 ＋ 버튼이 나와요.</p></div></section>') +
        '\n</main>\n\n';
      var content = top + body + tpl.slice(footStart);
      state.path = path;
      state.sha = null;
      state.content = content;
      if (FX) FX.loadPage(content);
      var sel = $('pePage');
      var o = document.createElement('option');
      o.value = path; o.textContent = path + ' (새 페이지)';
      sel.appendChild(o); sel.value = path;
      loadPageIntoEditor(content);
      $('peHint').innerHTML = '새 페이지 <b>' + path + '</b> — 아직 사이트에 없어요. 다 만든 뒤 <b>저장</b>을 누르면 올라가요.';
      toast('새 페이지를 만들었어요', 'ok', 2000);
    } catch (err) {
      if (err.message !== 'unauthorized') toast(err.message, 'error', 6000);
    } finally {
      refreshSaveBtn();
    }
  }

  // ---------------------------------------------------------------- blocks
  // Built from the site's own classes (css/style.css) so new sections look
  // like the rest of the GADELO site out of the box.
  function defaultBlocks() {
    var IMG = 'images/hero-poster.jpg';
    var abs = function (p) { return new URL(p, SITE).href; };
    return [
      { id: 'g-heading', label: '제목', category: '기본', content: '<h2>제목을 입력하세요</h2>' },
      { id: 'g-eyebrow', label: '작은 머리글', category: '기본', content: '<span class="eyebrow">GADELO</span>' },
      { id: 'g-text', label: '텍스트', category: '기본', content: '<p>내용을 입력하세요. 더블클릭하면 바로 고칠 수 있어요.</p>' },
      { id: 'g-image', label: '이미지', category: '기본', activate: true, content: { type: 'image', style: { 'max-width': '100%', display: 'block' } } },
      { id: 'g-btn', label: '버튼', category: '기본', content: '<a href="#" class="btn btn-brass">버튼</a>' },
      { id: 'g-btn-outline', label: '테두리 버튼', category: '기본', content: '<a href="#" class="btn btn-outline">버튼</a>' },
      { id: 'g-chips', label: '컵노트 칩', category: '기본', content: '<div class="seasonal-chips"><span class="chip">Note 1</span><span class="chip">Note 2</span><span class="chip">Note 3</span></div>' },
      { id: 'g-pills', label: '가치 알약', category: '기본', content: '<div class="value-pills"><span class="pill">Quality</span><span class="pill">Creativity</span><span class="pill">Purpose</span></div>' },
      { id: 'g-spacer', label: '여백', category: '기본', content: '<div style="height:48px;"></div>' },
      { id: 'g-cols2', label: '2단', category: '레이아웃', content: '<div style="display:flex;flex-wrap:wrap;gap:32px;"><div style="flex:1 1 280px;min-height:80px;"></div><div style="flex:1 1 280px;min-height:80px;"></div></div>' },
      { id: 'g-cols3', label: '3단', category: '레이아웃', content: '<div style="display:flex;flex-wrap:wrap;gap:24px;"><div style="flex:1 1 220px;min-height:80px;"></div><div style="flex:1 1 220px;min-height:80px;"></div><div style="flex:1 1 220px;min-height:80px;"></div></div>' },
      { id: 'g-statement', label: '브랜드 문구 섹션', category: 'GADELO 섹션', content:
        '<section class="statement"><div class="wrap"><span class="eyebrow" style="color:var(--brass);">GADELO</span><h2>큰 문구를<br>입력하세요.</h2><p>짧은 설명을 입력하세요.</p></div></section>' },
      { id: 'g-story', label: '이미지 + 이야기', category: 'GADELO 섹션', content:
        '<section id="story-' + Date.now().toString(36) + '"><div class="wrap about"><div class="about-visual"><img src="' + abs(IMG) + '" alt="" style="width:100%;height:100%;object-fit:cover;"></div>' +
        '<div><span class="eyebrow">OUR STORY</span><h2>제목을 입력하세요</h2><p>내용을 입력하세요.</p><div class="value-pills"><span class="pill">Quality</span><span class="pill">Creativity</span><span class="pill">Purpose</span></div></div></div></section>' },
      { id: 'g-feature', label: '시즌 특집', category: 'GADELO 섹션', content:
        '<section class="seasonal-feature"><div class="wrap seasonal-inner"><div class="seasonal-art"><img src="' + abs(IMG) + '" alt=""></div>' +
        '<div class="seasonal-copy"><div class="seasonal-badges"><span class="seasonal-badge">Limited</span><span class="seasonal-badge ghost">Seasonal Drop</span></div>' +
        '<span class="eyebrow">GADELO SPECIAL EDITION</span><h2>블렌드 이름</h2><p class="seasonal-sub">한 줄 소개</p><p>설명을 입력하세요.</p>' +
        '<div class="seasonal-chips"><span class="chip">Note 1</span><span class="chip">Note 2</span></div>' +
        '<div class="seasonal-cta-row"><a href="#" class="btn btn-brass">Shop Now</a></div></div></div></section>' },
      { id: 'g-community', label: '목록 + 숫자 강조', category: 'GADELO 섹션', content:
        '<section class="community"><div class="wrap community-inner"><div><span class="community-badge">배지 문구</span><h2>제목을 입력하세요</h2><p>내용을 입력하세요.</p>' +
        '<ul class="community-list"><li>항목 1</li><li>항목 2</li><li>항목 3</li></ul></div>' +
        '<div class="community-visual"><div class="big">01</div><div class="cap">설명</div><hr><div class="big">02</div><div class="cap">설명</div></div></div></section>' },
      { id: 'g-giveback', label: '배경 사진 + 안내', category: 'GADELO 섹션', content:
        '<section class="giveback"><div class="giveback-media" style="background-image:url(\'' + abs('images/giveback-training.jpg') + '\')"></div><div class="wrap giveback-inner"><div>' +
        '<span class="giveback-badge">배지 문구</span><h2>제목을 입력하세요</h2><p>내용을 입력하세요.</p><div class="hero-ctas"><a href="contact.html" class="btn btn-brass">문의하기</a></div></div>' +
        '<div class="giveback-visual"><div class="item"><span class="num">01</span><span class="cap">항목</span></div><div class="item"><span class="num">02</span><span class="cap">항목</span></div></div></div></section>' }
    ].concat(blocks);
  }

  // ---------------------------------------------------------------- UI wiring
  document.querySelectorAll('.pe-devices button').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('.pe-devices button').forEach(function (x) { x.classList.remove('active'); });
      b.classList.add('active');
      editor.setDevice(b.getAttribute('data-device'));
    });
  });
  document.querySelectorAll('.pe-tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      document.querySelectorAll('.pe-tab').forEach(function (t) { t.classList.toggle('active', t === tab); });
      document.querySelectorAll('.pe-tabbody').forEach(function (b) { b.hidden = b.getAttribute('data-body') !== tab.getAttribute('data-tab'); });
    });
  });
  $('peUndo').onclick = function () { editor.UndoManager.undo(); };
  $('peRedo').onclick = function () { editor.UndoManager.redo(); };
  $('pePreview').onclick = function () {
    previewing = !previewing;
    plusBtn.hidden = true; plusMenu.hidden = true;
    if (previewing) editor.runCommand('preview'); else editor.stopCommand('preview');
    document.body.classList.toggle('pe-previewing', previewing);
    $('pePreview').textContent = previewing ? '편집으로' : '미리보기';
  };
  $('pePage').onchange = function (e) { if (e.target.value) openPage(e.target.value); };
  $('peRegion').onchange = function (e) { if (e.target.value) jumpTo(e.target.value); };
  $('peNew').onclick = newPage;
  $('peSave').onclick = save;
  window.addEventListener('beforeunload', function (e) {
    if (dirty()) { e.preventDefault(); e.returnValue = ''; }
  });

  editor.on('load', loadPageList);
  window.gadeloPageEditor = { editor: editor, state: state, composeContent: composeContent, openPage: openPage }; // used by js/admin-pages-p1.js
})();
