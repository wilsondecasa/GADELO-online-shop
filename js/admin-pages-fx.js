// GADELO — admin page editor: 테마·프리셋 + 효과(연출) panels (2-A, 2026-12-20).
// Loaded BEFORE js/admin-pages.js, which calls window.GadeloFx.* hooks.
//
//   테마 tab  → one <style id="gb-theme"> block in the page's <head>, between
//               <!-- gb:theme --> … <!-- /gb:theme -->. It overrides the
//               site's CSS variables (css/style.css :root) and fonts for THIS
//               page only. The settings are kept as JSON in a comment inside
//               the block so the panel can reopen them.
//   효과 tab  → data-gb-* attributes on the selected element; css/gb-fx.css
//               and js/gb-fx.js make them work on the live site (they are
//               linked into <head> automatically on the first save).
//
// To add a preset: add an entry to PRESETS. To add an effect option: add it
// to FX_GROUPS here and a matching rule in css/gb-fx.css.
(function () {
  'use strict';

  var FX_VER = '20261220b';

  // ---------------------------------------------------------------- fonts
  var FONTS = {
    'Noto Sans KR':     { q: 'Noto+Sans+KR:wght@400;700', stack: "'Noto Sans KR',sans-serif", w: 700 },
    'Noto Serif KR':    { q: 'Noto+Serif+KR:wght@400;700', stack: "'Noto Serif KR',serif", w: 700 },
    'Black Han Sans':   { q: 'Black+Han+Sans', stack: "'Black Han Sans',sans-serif", w: 400 },
    'Gowun Batang':     { q: 'Gowun+Batang:wght@400;700', stack: "'Gowun Batang',serif", w: 700 },
    'Gowun Dodum':      { q: 'Gowun+Dodum', stack: "'Gowun Dodum',sans-serif", w: 400 },
    'Nanum Myeongjo':   { q: 'Nanum+Myeongjo:wght@400;700;800', stack: "'Nanum Myeongjo',serif", w: 800 },
    'Playfair Display': { q: 'Playfair+Display:wght@400;700&family=Noto+Serif+KR:wght@400;700', stack: "'Playfair Display','Noto Serif KR',serif", w: 700 },
    'Black Ops One':    { q: 'Black+Ops+One', stack: "'Black Ops One',cursive", w: 400 },
    'PT Serif':         { q: 'PT+Serif:ital,wght@0,400;0,700;1,400', stack: "'PT Serif',Georgia,serif", w: 700 },
    'Space Mono':       { q: 'Space+Mono:wght@400;700', stack: "'Space Mono',monospace", w: 700 }
  };

  // ---------------------------------------------------------------- colours
  // key → CSS variable in css/style.css (onAccent is ours: text on accent buttons)
  var COLORS = [
    ['bg', '페이지 배경'], ['surface', '카드·입력칸'], ['od-soft', '섹션 면'], ['od', '진한 면'],
    ['khaki', '제목·강조 글자'], ['ink', '본문 글자'], ['olive-text', '보조 글자'],
    ['brass', '포인트 색'], ['brass-dark', '포인트 진하게'], ['onAccent', '버튼 글자'], ['sand-line', '선']
  ];
  var BASE = { // GADELO 기본 (css/style.css :root)
    'od': '#242611', 'od-soft': '#2c2f18', 'od-line': '#3a3e22', 'bg': '#121109', 'surface': '#1c1a11',
    'khaki': '#EFEAD6', 'khaki-dim': '#2a2717', 'sand-line': '#3c3a2a', 'charcoal': '#0a0906',
    'brass': '#D8AC52', 'brass-dark': '#C79A46', 'field-rust': '#D07047', 'olive-text': '#B7B191',
    'ink': '#E4DFC9', 'onAccent': '#0a0906'
  };

  var PRESETS = [
    { id: '', name: 'GADELO 기본', desc: '지금 사이트 그대로', vars: BASE, head: '', body: '', label: '', radius: '2px' },
    { id: 'minimal', name: '미니멀·모던', desc: '흰 바탕, 깔끔한 고딕', light: true, radius: '6px', head: 'Noto Sans KR', body: 'Noto Sans KR', label: 'Noto Sans KR',
      vars: { 'od': '#EDEBE5', 'od-soft': '#F3F2EE', 'od-line': '#DCD9D0', 'bg': '#FFFFFF', 'surface': '#F6F5F1', 'khaki': '#151513', 'khaki-dim': '#EEEDE8',
        'sand-line': '#E2E0D9', 'charcoal': '#151513', 'brass': '#151513', 'brass-dark': '#3A3A36', 'field-rust': '#C2410C', 'olive-text': '#6A6A63', 'ink': '#2A2A27', 'onAccent': '#FFFFFF' } },
    { id: 'warm', name: '따뜻한 카페', desc: '크림색, 부드러운 명조', light: true, radius: '10px', head: 'Gowun Batang', body: 'Gowun Dodum', label: 'Gowun Dodum',
      vars: { 'od': '#E9DCC7', 'od-soft': '#F1E6D4', 'od-line': '#D9C7AA', 'bg': '#FAF4EA', 'surface': '#FFFBF4', 'khaki': '#3A2617', 'khaki-dim': '#F1E6D6',
        'sand-line': '#E3D3BB', 'charcoal': '#2B1D13', 'brass': '#A8612F', 'brass-dark': '#8A4C22', 'field-rust': '#B4532A', 'olive-text': '#7B6450', 'ink': '#4A3727', 'onAccent': '#FFF8EE' } },
    { id: 'bold', name: '볼드·스트릿', desc: '검정 + 형광, 두꺼운 제목', radius: '0px', head: 'Black Han Sans', body: 'Noto Sans KR', label: 'Space Mono',
      vars: { 'od': '#161616', 'od-soft': '#1E1E1E', 'od-line': '#2E2E2E', 'bg': '#0A0A0A', 'surface': '#151515', 'khaki': '#FFFFFF', 'khaki-dim': '#1F1F1F',
        'sand-line': '#2A2A2A', 'charcoal': '#0A0A0A', 'brass': '#E6FF3D', 'brass-dark': '#CDE21F', 'field-rust': '#FF4D2E', 'olive-text': '#A6A6A6', 'ink': '#EDEDED', 'onAccent': '#0A0A0A' } },
    { id: 'luxe', name: '고급·다크', desc: '깊은 검정 + 골드, 세리프', radius: '0px', head: 'Playfair Display', body: 'Noto Serif KR', label: '',
      vars: { 'od': '#141416', 'od-soft': '#18181B', 'od-line': '#2A2A2E', 'bg': '#0B0B0D', 'surface': '#151518', 'khaki': '#F3EDE1', 'khaki-dim': '#1C1C20',
        'sand-line': '#2B2A28', 'charcoal': '#0B0B0D', 'brass': '#C8A96A', 'brass-dark': '#B08F52', 'field-rust': '#B5654A', 'olive-text': '#9E978A', 'ink': '#E6E0D4', 'onAccent': '#0B0B0D' } }
  ];

  // ---------------------------------------------------------------- effects
  var FX_GROUPS = [
    { title: '나타나기 (스크롤하면)', items: [
      { attr: 'data-gb-anim', label: '효과', opts: [['', '없음'], ['fade', '서서히'], ['slide-up', '아래에서 올라오기'], ['slide-left', '왼쪽에서'], ['slide-right', '오른쪽에서'], ['zoom', '작았다가 커지기'], ['blur', '흐릿했다가 선명하게']] },
      { attr: 'data-gb-dur', label: '속도', opts: [['', '보통'], ['fast', '빠르게'], ['slow', '느리게']] },
      { attr: 'data-gb-delay', label: '시작 지연', opts: [['', '바로'], ['200', '0.2초'], ['400', '0.4초'], ['600', '0.6초'], ['800', '0.8초']] }
    ] },
    { title: '마우스 올렸을 때', items: [
      { attr: 'data-gb-hover', label: '효과', opts: [['', '없음'], ['zoom', '사진 살짝 확대'], ['lift', '카드 떠오르기'], ['color', '색 바뀌기 (버튼)'], ['bright', '밝아지기']] }
    ] },
    { title: '배경 연출 (섹션에 추천)', items: [
      { attr: 'data-gb-ov', label: '덮는 색 진하기', opts: [['', '없음'], ['20', '20%'], ['40', '40%'], ['60', '60%'], ['80', '80%']] },
      { attr: 'data-gb-ovc', label: '덮는 색', opts: [['', '검정'], ['brand', '브랜드 올리브'], ['accent', '포인트 색'], ['white', '흰색']] },
      { attr: 'data-gb-grad', label: '그라데이션', opts: [['', '없음'], ['bottom', '아래로 어둡게'], ['top', '위로 어둡게'], ['side', '왼쪽 어둡게'], ['brand', '브랜드 색']] },
      { attr: 'data-gb-blur', label: '배경 흐림', opts: [['', '없음'], ['soft', '약하게'], ['strong', '강하게']] },
      { attr: 'data-gb-parallax', label: '배경 사진 고정 (패럴랙스)', opts: [['', '끔'], ['1', '켬']] },
      { attr: 'data-gb-video', label: '배경 영상 주소', text: true, placeholder: 'videos/hero-coffee-farm.mp4' }
    ] },
    { title: '흐르는 띠', onlyClass: 'gb-marquee', items: [
      { attr: 'data-gb-marquee', label: '속도', opts: [['normal', '보통'], ['slow', '느리게'], ['fast', '빠르게']] },
      { attr: 'data-gb-dir', label: '방향', opts: [['', '왼쪽으로'], ['rev', '오른쪽으로']] }
    ] }
  ];

  // ---------------------------------------------------------------- theme css
  var THEME_RE = /\n?<!-- gb:theme -->[\s\S]*?<!-- \/gb:theme -->\n?/;
  function parseTheme(content) {
    var m = String(content || '').match(THEME_RE);
    if (!m) return null;
    var j = m[0].match(/\/\* gb-theme (\{[\s\S]*?\}) \*\//);
    try { return j ? JSON.parse(j[1]) : null; } catch (e) { return null; }
  }
  function themeCss(cfg) {
    if (!cfg) return '';
    var fams = [];
    [cfg.head, cfg.body, cfg.label].forEach(function (f) { if (f && FONTS[f] && fams.indexOf(FONTS[f].q) < 0) fams.push(FONTS[f].q); });
    var v = cfg.vars || {};
    var lines = ['/* gb-theme ' + JSON.stringify(cfg).replace(/\*\//g, '* /') + ' */'];
    if (fams.length) lines.push("@import url('https://fonts.googleapis.com/css2?family=" + fams.join('&family=') + "&display=swap');");
    var decl = Object.keys(v).filter(function (k) { return k !== 'onAccent' && /^#[0-9a-f]{3,8}$/i.test(v[k]); })
      .map(function (k) { return '--' + k + ':' + v[k] + ';'; });
    if (cfg.radius) decl.push('--radius:' + cfg.radius + ';');
    if (cfg.light) decl.push('--shadow:0 10px 30px rgba(0,0,0,.08);');
    lines.push(':root{' + decl.join('') + '}');
    if (v.onAccent) {
      lines.push('.btn-brass,.btn-outline:hover,.cart-count{color:' + v.onAccent + ';}');
      lines.push('.btn-brass:hover{background:var(--brass-dark);border-color:var(--brass-dark);}');
    }
    if (cfg.radius) lines.push('.btn,.chip,.pill,.seasonal-badge,input,select,textarea{border-radius:var(--radius);}');
    // Photo/video sections keep light text whatever the page colours are.
    if (cfg.light) {
      lines.push('header,.hero,.giveback,.statement{--khaki:#F4F1E8;--ink:#ECE8DC;--olive-text:#D2CCB6;}');
      lines.push('.community p,.community-list li,.community-visual .cap{color:var(--ink);}');
      lines.push('.community-visual,.community-visual hr{border-color:var(--sand-line);}');
    }
    if (cfg.body && FONTS[cfg.body]) lines.push('body{font-family:' + FONTS[cfg.body].stack + ';}');
    if (cfg.head && FONTS[cfg.head]) lines.push('h1,h2,h3,.stencil,.blend-name-link,.blend-art .name-en,.gb-marquee-item{font-family:' + FONTS[cfg.head].stack + ';font-weight:' + FONTS[cfg.head].w + ';}');
    if (cfg.label && FONTS[cfg.label]) lines.push('.eyebrow,.mono,.btn,.chip,.pill,.section-tag,nav.primary a{font-family:' + FONTS[cfg.label].stack + ';}');
    return lines.join('\n');
  }

  // ---------------------------------------------------------------- module
  var ctx = null;           // { editor, toast }
  var theme = null;         // current theme cfg (null = GADELO 기본)
  var themeOrig = 'null';   // JSON of theme as loaded from the file
  var el = function (tag, attrs, html) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (html != null) e.innerHTML = html;
    return e;
  };

  function canvasDoc() { try { return ctx.editor.Canvas.getDocument(); } catch (e) { return null; } }
  function canvasWin() { try { return ctx.editor.Canvas.getWindow(); } catch (e) { return null; } }
  function paintCanvasTheme() {
    var doc = canvasDoc();
    if (!doc || !doc.head) return;
    var s = doc.getElementById('gb-theme-live');
    if (!s) { s = doc.createElement('style'); s.id = 'gb-theme-live'; doc.head.appendChild(s); }
    else doc.head.appendChild(s); // keep it last
    s.textContent = themeCss(theme);
    // the page background lives on <body> of the real page; mirror it here
    if (doc.body) doc.body.style.background = 'var(--bg)';
  }
  var refreshTimer;
  function refreshCanvasFx() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function () {
      var w = canvasWin();
      var doc = canvasDoc();
      if (doc) { doc.documentElement.classList.add('gb-editing'); doc.documentElement.classList.remove('gb-fx'); }
      if (w && w.gbFx) w.gbFx.refresh();
    }, 120);
  }

  // ---------------------------------------------------------------- theme panel
  function currentVars() {
    var out = {};
    Object.keys(BASE).forEach(function (k) { out[k] = (theme && theme.vars && theme.vars[k]) || BASE[k]; });
    return out;
  }
  function setTheme(cfg) {
    theme = cfg;
    paintCanvasTheme();
    renderTheme();
    if (ctx.onChange) ctx.onChange();
  }
  function customize(patch) {
    var base = theme ? JSON.parse(JSON.stringify(theme)) : { preset: 'custom', vars: Object.assign({}, BASE), head: '', body: '', label: '', radius: '2px' };
    if (patch.vars) base.vars = Object.assign({}, base.vars || {}, patch.vars);
    ['head', 'body', 'label', 'radius'].forEach(function (k) { if (k in patch) base[k] = patch[k]; });
    if (base.preset && base.preset.indexOf('+') < 0 && base.preset !== 'custom') base.preset = base.preset + '+';
    setTheme(base);
  }
  function fontSelect(key, label) {
    var cur = theme ? (theme[key] || '') : '';
    var opts = '<option value="">' + (key === 'head' ? 'GADELO 기본 (Black Ops One)' : key === 'body' ? 'GADELO 기본 (PT Serif)' : 'GADELO 기본 (Space Mono)') + '</option>' +
      Object.keys(FONTS).map(function (f) { return '<option' + (f === cur ? ' selected' : '') + '>' + f + '</option>'; }).join('');
    var wrap = el('label', { class: 'fx-row' }, '<span>' + label + '</span><select>' + opts + '</select>');
    wrap.querySelector('select').onchange = function (e) { var p = {}; p[key] = e.target.value; customize(p); };
    return wrap;
  }
  function renderTheme() {
    var box = document.getElementById('peTheme');
    if (!box) return;
    box.innerHTML = '';
    box.appendChild(el('p', { class: 'fx-note' }, '<b>이 페이지</b> 전체의 색과 글꼴이에요. 고른 뒤 <b>저장</b>해야 사이트에 반영돼요.'));
    var presetId = theme ? String(theme.preset || 'custom').replace('+', '') : '';
    var grid = el('div', { class: 'fx-presets' });
    PRESETS.forEach(function (p) {
      var v = p.vars;
      var b = el('button', { type: 'button', class: 'fx-preset' + (p.id === presetId ? ' active' : '') },
        '<span class="fx-sw" style="background:' + v.bg + ';border-color:' + v['sand-line'] + '">' +
        '<i style="background:' + v.khaki + '"></i><i style="background:' + v.brass + '"></i><i style="background:' + v['od-soft'] + '"></i></span>' +
        '<b>' + p.name + '</b><small>' + p.desc + '</small>');
      b.onclick = function () {
        if (!p.id) { setTheme(null); return; }
        setTheme({ preset: p.id, light: !!p.light, vars: Object.assign({}, p.vars), head: p.head, body: p.body, label: p.label, radius: p.radius });
      };
      grid.appendChild(b);
    });
    box.appendChild(grid);
    if (theme && String(theme.preset).indexOf('+') > 0) box.appendChild(el('p', { class: 'fx-note' }, '프리셋에서 조금 바꾼 상태예요.'));

    box.appendChild(el('div', { class: 'fx-h' }, '글꼴'));
    box.appendChild(fontSelect('head', '제목'));
    box.appendChild(fontSelect('body', '본문'));
    box.appendChild(fontSelect('label', '작은 글씨·버튼'));
    var rad = el('label', { class: 'fx-row' }, '<span>모서리</span><select>' +
      [['0px', '각지게'], ['2px', '살짝 (기본)'], ['6px', '둥글게'], ['10px', '부드럽게'], ['16px', '많이 둥글게'], ['999px', '알약 모양']].map(function (o) {
        return '<option value="' + o[0] + '"' + (((theme && theme.radius) || '2px') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select>');
    rad.querySelector('select').onchange = function (e) { customize({ radius: e.target.value }); };
    box.appendChild(rad);

    box.appendChild(el('div', { class: 'fx-h' }, '색'));
    var cv = currentVars();
    COLORS.forEach(function (c) {
      var row = el('label', { class: 'fx-row fx-color' }, '<span>' + c[1] + '</span><input type="color" value="' + cv[c[0]].slice(0, 7) + '"><code>' + cv[c[0]] + '</code>');
      var inp = row.querySelector('input');
      inp.oninput = function () {
        row.querySelector('code').textContent = inp.value;
        var doc = canvasDoc(); // live preview without re-rendering the panel
        if (doc) doc.documentElement.style.setProperty('--' + c[0], inp.value);
      };
      inp.onchange = function () {
        var doc = canvasDoc();
        if (doc) doc.documentElement.style.removeProperty('--' + c[0]);
        var p = {}; p[c[0]] = inp.value; customize({ vars: p });
      };
      box.appendChild(row);
    });
    var reset = el('button', { type: 'button', class: 'pe-ghost fx-wide' }, 'GADELO 기본으로 되돌리기');
    reset.onclick = function () { setTheme(null); };
    box.appendChild(reset);
  }

  // ---------------------------------------------------------------- effects panel
  function renderFx() {
    var box = document.getElementById('peFx');
    if (!box) return;
    var comp = ctx.editor.getSelected();
    box.innerHTML = '';
    if (!comp || comp.get('type') === 'wrapper') {
      box.appendChild(el('p', { class: 'fx-note' }, '화면에서 섹션·사진·버튼 같은 요소를 클릭하면 움직임과 배경 연출을 고를 수 있어요.<br><br><b>팁</b> · 섹션 전체를 고르려면 <b>레이어</b> 탭에서 고르면 편해요.'));
      return;
    }
    var attrs = comp.getAttributes();
    var classes = (attrs['class'] || '') + ' ' + comp.getClasses().join(' ');
    var name = comp.getName ? comp.getName() : comp.get('tagName');
    box.appendChild(el('p', { class: 'fx-note' }, '선택: <b>' + String(name).replace(/</g, '&lt;') + '</b>'));
    FX_GROUPS.forEach(function (g) {
      if (g.onlyClass && classes.indexOf(g.onlyClass) < 0) return;
      box.appendChild(el('div', { class: 'fx-h' }, g.title));
      g.items.forEach(function (it) {
        var cur = attrs[it.attr] || '';
        var row;
        if (it.text) {
          row = el('label', { class: 'fx-row fx-col' }, '<span>' + it.label + '</span><input type="text" placeholder="' + it.placeholder + '">');
          var t = row.querySelector('input');
          t.value = cur;
          t.onchange = function () { setAttr(comp, it.attr, t.value.trim()); };
        } else {
          row = el('label', { class: 'fx-row' }, '<span>' + it.label + '</span><select>' + it.opts.map(function (o) {
            return '<option value="' + o[0] + '"' + (o[0] === cur ? ' selected' : '') + '>' + o[1] + '</option>';
          }).join('') + '</select>');
          row.querySelector('select').onchange = function (e) { setAttr(comp, it.attr, e.target.value); };
        }
        box.appendChild(row);
      });
    });
    var play = el('button', { type: 'button', class: 'pe-ghost fx-wide' }, '▶ 나타나기 효과 미리 보기');
    play.onclick = function () { var w = canvasWin(); if (w && w.gbFx) w.gbFx.replay(); };
    box.appendChild(play);
    var clear = el('button', { type: 'button', class: 'pe-ghost fx-wide' }, '이 요소의 효과 모두 지우기');
    clear.onclick = function () {
      Object.keys(comp.getAttributes()).forEach(function (k) {
        if (/^data-gb-/.test(k) && k !== 'data-gb-marquee') setAttr(comp, k, '', true);
      });
      renderFx();
    };
    box.appendChild(clear);
  }
  function setAttr(comp, name, value, quiet) {
    if (value) { var a = {}; a[name] = value; comp.addAttributes(a); }
    else comp.removeAttributes(name);
    refreshCanvasFx();
    if (!quiet && name === 'data-gb-anim' && value) { var w = canvasWin(); if (w && w.gbFx) setTimeout(function () { w.gbFx.replay(); }, 150); }
  }

  // ---------------------------------------------------------------- blocks
  function addBlocks(editor) {
    var bm = editor.BlockManager;
    var items = ['COVENANT', 'LOGOS', 'GOOD WILL', 'FREEDOM', 'ROASTED IN KOREA'];
    bm.add('fx-marquee', { label: '흐르는 띠', category: '연출', content:
      '<div class="gb-marquee" data-gb-marquee="normal"><div class="gb-marquee-track">' +
      items.map(function (t) { return '<span class="gb-marquee-item">' + t + '</span><span class="gb-marquee-item gb-marquee-dot">✦</span>'; }).join('') +
      '</div></div>' });
    bm.add('fx-video', { label: '영상 배경 섹션', category: '연출', content:
      '<section data-gb-video="videos/hero-coffee-farm.mp4" data-gb-ov="40" data-gb-grad="bottom" style="min-height:70vh;display:flex;align-items:center;color:#F4F1E8;">' +
      '<div class="wrap" style="width:100%;"><span class="eyebrow" style="color:var(--brass);" data-gb-anim="fade">GADELO</span>' +
      '<h2 style="font-size:clamp(32px,5vw,60px);margin:10px 0 14px;" data-gb-anim="slide-up" data-gb-delay="200">큰 문구를 입력하세요</h2>' +
      '<p style="max-width:560px;" data-gb-anim="slide-up" data-gb-delay="400">짧은 설명을 입력하세요. 배경 영상 주소는 효과 탭에서 바꿀 수 있어요.</p></div></section>' });
    bm.add('fx-photo', { label: '사진 배경 + 고정', category: '연출', content:
      '<section data-gb-parallax="1" data-gb-ov="60" style="min-height:60vh;display:flex;align-items:center;text-align:center;color:#F4F1E8;background-image:url(\'images/hero-poster.jpg\');background-size:cover;background-position:center;">' +
      '<div class="wrap" style="width:100%;"><h2 style="font-size:clamp(28px,4vw,48px);" data-gb-anim="zoom">제목을 입력하세요</h2><p data-gb-anim="fade" data-gb-delay="200">스크롤하면 사진은 고정되고 글만 지나가요.</p></div></section>' });
    var card = function (n, d) {
      return '<div data-gb-anim="slide-up" data-gb-delay="' + d + '" data-gb-hover="lift" style="flex:1 1 240px;background:var(--surface);border:1px solid var(--sand-line);border-radius:var(--radius);overflow:hidden;">' +
        '<div data-gb-hover="zoom" style="aspect-ratio:4/3;"><img src="images/hero-poster.jpg" alt="" style="width:100%;height:100%;object-fit:cover;"></div>' +
        '<div style="padding:20px 22px 24px;"><span class="eyebrow">0' + n + '</span><h3 style="margin:8px 0 6px;color:var(--khaki);">카드 제목</h3><p style="margin:0;color:var(--olive-text);">짧은 설명을 입력하세요.</p></div></div>';
    };
    bm.add('fx-cards', { label: '움직이는 카드 3개', category: '연출', content:
      '<section style="padding:80px 0;"><div class="wrap"><div style="display:flex;flex-wrap:wrap;gap:24px;">' + card(1, '') + card(2, '200') + card(3, '400') + '</div></div></section>' });
  }

  // ---------------------------------------------------------------- hooks for admin-pages.js
  window.GadeloFx = {
    canvasStyles: function (site) { return [new URL('css/gb-fx.css?v=' + FX_VER, site).href]; },
    canvasScripts: function (site) { return [new URL('js/gb-fx.js?v=' + FX_VER, site).href]; },
    init: function (c) {
      ctx = c;
      var editor = c.editor;
      addBlocks(editor);
      editor.on('component:selected component:deselected', renderFx);
      editor.on('component:update:attributes', function () { refreshCanvasFx(); });
      editor.on('canvas:frame:load', function () { paintCanvasTheme(); refreshCanvasFx(); });
      editor.on('load', function () { paintCanvasTheme(); refreshCanvasFx(); renderFx(); renderTheme(); });
    },
    afterRegionLoad: function () { refreshCanvasFx(); renderFx(); },
    loadPage: function (content) {
      theme = parseTheme(content);
      themeOrig = JSON.stringify(theme);
      paintCanvasTheme();
      renderTheme();
    },
    isDirty: function () { return JSON.stringify(theme) !== themeOrig; },
    // Called with the page as it will be saved. `changed` = some region changed.
    apply: function (content, changed) {
      var themeChanged = this.isDirty();
      if (!changed && !themeChanged) return content;
      var out = content;
      if (out.indexOf('css/gb-fx.css') < 0 && out.indexOf('</head>') > 0) {
        out = out.replace('</head>', '<!-- 연출 엔진 (관리자 페이지 편집기 효과 탭) -->\n<link rel="stylesheet" href="css/gb-fx.css?v=' + FX_VER + '">\n<script src="js/gb-fx.js?v=' + FX_VER + '"></script>\n</head>');
      }
      if (themeChanged) {
        out = out.replace(THEME_RE, '\n');
        if (theme) out = out.replace('</head>', '<!-- gb:theme -->\n<style id="gb-theme">\n' + themeCss(theme) + '\n</style>\n<!-- /gb:theme -->\n</head>');
      }
      return out;
    },
    saved: function () { themeOrig = JSON.stringify(theme); },
    themeLabel: function () { return this.isDirty() ? '테마' : ''; },
    _themeCss: themeCss, _presets: PRESETS // for tests
  };
})();
