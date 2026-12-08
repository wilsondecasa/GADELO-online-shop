// GADELO — admin.html "Products" tab (2026-12-08, 3단계 — 어드민에서 원두 올리기).
//
// Add or edit a blend without touching code: pick a bean-card photo, type
// the names/description, set 200g/400g prices, save. The Worker stores it
// in D1 (see "PRODUCT ADMIN" in paypal-worker/worker.js); the site picks it
// up through js/products-remote.js within about a minute (GET /products is
// cached 60s), and create-order charges exactly the price saved here.
//
// Blends that were launched in code (js/products.js, loaded on admin.html
// too) are copied into the DB automatically the first time this tab opens
// ('import' mode on the Worker), so the list here is every product on the
// site and the DB copy is what the site shows from then on.
//
// Uses the same admin token admin.js stores (localStorage
// 'gadelo_admin_token'); a 401 sends the page back to the login form via
// window.gadeloAdminLogout (defined in admin.js).
(function () {
  var API_BASE = 'https://divine-recipe-157e.gadelo.workers.dev';
  var TOKEN_KEY = 'gadelo_admin_token';
  // Bean-card photos are resized in the browser before upload so a phone
  // photo (several MB) becomes a ~100–300KB image — same rough size as the
  // site's existing card1.webp files (817×1044).
  var MAX_W = 900;
  var MAX_H = 1150;

  var $ = function (id) { return document.getElementById(id); };
  var tabsEl = $('adminTabs');
  var ordersSection = $('adminOrders');
  var productsSection = $('adminProducts');
  var tableBody = $('apTableBody');
  var statusEl = $('apStatus');
  var form = $('apForm');
  var formTitle = $('apFormTitle');
  var formError = $('apFormError');
  var saveBtn = $('apSaveBtn');
  var imageFileEl = $('apImageFile');
  var imagePreview = $('apImagePreview');
  var imageStatus = $('apImageStatus');

  var products = [];
  var editing = null;      // slug being edited, or null for a new product
  var imageUrl = '';       // uploaded image URL for the form
  var uploading = false;

  function token() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtUSD(n) { return '$' + (Number(n) || 0).toFixed(2); }

  // 10% military discount display: list price = selling price / 0.9,
  // rounded to the same .99 ending the rest of the site uses
  // (17.99 → 19.99, 26.99 → 29.99).
  function compareAtFor(price) {
    return Math.round((Math.ceil(price / 0.9) - 0.01) * 100) / 100;
  }

  async function api(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({ Authorization: 'Bearer ' + token() }, opts.headers || {});
    var res = await fetch(API_BASE + path, opts);
    if (res.status === 401) {
      if (window.gadeloAdminLogout) window.gadeloAdminLogout('Session expired — please log in again.');
      throw new Error('로그인이 만료됐어요. 다시 로그인해 주세요.');
    }
    var data = {};
    try { data = await res.json(); } catch (e) { data = {}; }
    if (!res.ok) throw new Error(data.message || data.error || ('요청 실패 (' + res.status + ')'));
    return data;
  }

  // ---------- Tabs ----------
  function showView(view) {
    if (!tabsEl) return;
    tabsEl.querySelectorAll('.admin-tab').forEach(function (t) {
      t.classList.toggle('active', t.getAttribute('data-view') === view);
    });
    if (ordersSection) ordersSection.hidden = view !== 'orders';
    if (productsSection) productsSection.hidden = view !== 'products';
    if (view === 'products') loadProducts();
  }
  if (tabsEl) {
    tabsEl.querySelectorAll('.admin-tab').forEach(function (t) {
      t.addEventListener('click', function () { showView(t.getAttribute('data-view')); });
    });
  }

  // ---------- List ----------
  async function loadProducts() {
    if (statusEl) statusEl.textContent = '불러오는 중…';
    try {
      var data = await api('/admin/products');
      products = data.products || [];
      var imported = await importBuiltIns(data.builtIn || []);
      if (imported) {
        data = await api('/admin/products');
        products = data.products || [];
      }
      renderList();
      if (statusEl) {
        statusEl.textContent = (products.length ? products.length + '개 상품' : '') +
          (imported ? ' · 기존 원두 ' + imported + '개를 이 목록으로 옮겼어요.' : '');
      }
    } catch (err) {
      if (statusEl) statusEl.textContent = '상품을 불러오지 못했어요: ' + err.message;
    }
  }

  // Copies blends from js/products.js that aren't in the DB yet, keeping
  // their products.js order (sort 10, 20, ...) and every field as-is, so the
  // site looks exactly the same right after the move.
  async function importBuiltIns(builtInSlugs) {
    if (typeof GADELO_PRODUCTS === 'undefined') return 0;
    var have = {};
    products.forEach(function (p) { have[p.slug] = true; });
    var order = Object.keys(GADELO_PRODUCTS);
    var count = 0;
    for (var i = 0; i < order.length; i++) {
      var slug = order[i];
      var src = GADELO_PRODUCTS[slug];
      if (have[slug] || builtInSlugs.indexOf(slug) === -1 || !src) continue;
      if (statusEl) statusEl.textContent = '기존 원두를 목록으로 옮기는 중… (' + src.nameEn + ')';
      var copy = JSON.parse(JSON.stringify(src));
      copy.slug = slug;
      copy.active = true;
      copy.sort = (i + 1) * 10;
      await api('/admin/products/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'import', product: copy })
      });
      count++;
    }
    return count;
  }

  function renderList() {
    if (!tableBody) return;
    if (!products.length) {
      tableBody.innerHTML = '<tr><td colspan="5" class="admin-empty">아직 여기서 올린 상품이 없어요. 위의 "+ 새 원두 올리기"를 눌러 주세요.</td></tr>';
      return;
    }
    tableBody.innerHTML = products.map(function (p) {
      var prices = Object.keys(p.prices || {}).map(function (k) {
        return (k === '1000' ? '1kg' : k + 'g') + ' ' + fmtUSD(p.prices[k]);
      }).join('<br>');
      var state = !p.active ? '<span class="admin-status admin-status-pending">숨김</span>'
        : p.soldOut ? '<span class="admin-status admin-status-pending">품절</span>'
        : '<span class="admin-status admin-status-paid">판매 중</span>';
      var thumbSrc = (p.images && p.images.card1) || p.image;
      var thumb = thumbSrc ? '<img class="ap-thumb" src="' + esc(thumbSrc) + '" alt="">' : '<span class="ap-thumb"></span>';
      var link = 'product.html?blend=' + encodeURIComponent(p.slug);
      return '<tr>' +
        '<td>' + thumb + '</td>' +
        '<td>' + esc(p.nameEn) + (p.nameKo ? '<br><span class="admin-dim">' + esc(p.nameKo) + '</span>' : '') +
          '<br><a class="admin-dim" href="' + link + '" target="_blank" rel="noopener" style="text-decoration:underline;">사이트에서 보기</a></td>' +
        '<td>' + prices + '</td>' +
        '<td>' + state + '</td>' +
        '<td><div class="ap-row-actions">' +
          '<button type="button" data-act="edit" data-slug="' + esc(p.slug) + '">수정</button>' +
          '<button type="button" data-act="soldout" data-slug="' + esc(p.slug) + '">' + (p.soldOut ? '판매 재개' : '품절로') + '</button>' +
          '<button type="button" data-act="active" data-slug="' + esc(p.slug) + '">' + (p.active ? '숨기기' : '다시 보이기') + '</button>' +
        '</div></td>' +
      '</tr>';
    }).join('');
    tableBody.querySelectorAll('button[data-act]').forEach(function (btn) {
      btn.addEventListener('click', function () { onRowAction(btn.getAttribute('data-act'), btn.getAttribute('data-slug'), btn); });
    });
  }

  function findProduct(slug) {
    return products.filter(function (p) { return p.slug === slug; })[0];
  }

  async function onRowAction(act, slug, btn) {
    var p = findProduct(slug);
    if (!p) return;
    if (act === 'edit') { openForm(p); return; }
    var copy = JSON.parse(JSON.stringify(p));
    if (act === 'soldout') copy.soldOut = !p.soldOut;
    if (act === 'active') copy.active = !p.active;
    btn.disabled = true;
    try {
      await api('/admin/products/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product: copy })
      });
      await loadProducts();
      if (statusEl) statusEl.textContent = '저장했어요. 사이트에는 1분 안에 반영돼요.';
    } catch (err) {
      btn.disabled = false;
      alert('저장하지 못했어요: ' + err.message);
    }
  }

  // ---------- Form ----------
  function setImage(url) {
    imageUrl = url || '';
    if (!imagePreview) return;
    imagePreview.innerHTML = imageUrl ? '<img src="' + esc(imageUrl) + '" alt="">' : '<span>사진 없음</span>';
  }

  function openForm(p) {
    editing = p ? p.slug : null;
    if (formTitle) formTitle.textContent = p ? '상품 수정: ' + p.nameEn : '새 원두 올리기';
    $('apNameEn').value = p ? p.nameEn || '' : '';
    $('apNameKo').value = p ? p.nameKo || '' : '';
    $('apPrice200').value = p && p.prices && p.prices[200] ? p.prices[200] : '';
    $('apPrice400').value = p && p.prices && p.prices[400] ? p.prices[400] : '';
    $('apPrice1000').value = p && p.prices && p.prices[1000] ? p.prices[1000] : '';
    $('apRoast').value = p ? p.roastLevel || 'medium' : 'medium';
    $('apCupNotes').value = p ? p.cupNotes || '' : '';
    $('apOriginEn').value = p ? p.originEn || '' : '';
    $('apDescEn').value = p ? (p.descEn || []).join('\n\n') : '';
    $('apDescKo').value = p ? (p.descKo || []).join('\n\n') : '';
    $('apDiscount').checked = p ? Object.keys(p.compareAtPrices || {}).length > 0 : true;
    $('apSoldOut').checked = p ? !!p.soldOut : false;
    $('apActive').checked = p ? p.active !== false : true;
    if (imageFileEl) imageFileEl.value = '';
    if (imageStatus) imageStatus.textContent = '세로 사진 추천 (원두카드 앞면). 자동으로 줄여서 올라가요.';
    setImage(p ? ((p.images && p.images.card1) || p.image) : '');
    if (formError) formError.hidden = true;
    form.hidden = false;
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function closeForm() {
    form.hidden = true;
    editing = null;
  }

  function showFormError(msg) {
    if (!formError) return;
    formError.textContent = msg;
    formError.hidden = false;
  }

  function resizeImage(file) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      var objectUrl = URL.createObjectURL(file);
      img.onload = function () {
        URL.revokeObjectURL(objectUrl);
        var scale = Math.min(1, MAX_W / img.naturalWidth, MAX_H / img.naturalHeight);
        var w = Math.round(img.naturalWidth * scale);
        var h = Math.round(img.naturalHeight * scale);
        var canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        canvas.toBlob(function (blob) {
          // Some browsers can't encode WebP and quietly return PNG — fall
          // back to JPEG then, which every browser can encode and is small.
          if (blob && blob.type === 'image/webp') { resolve(blob); return; }
          canvas.toBlob(function (jpg) {
            if (jpg) resolve(jpg); else reject(new Error('사진을 변환하지 못했어요'));
          }, 'image/jpeg', 0.85);
        }, 'image/webp', 0.85);
      };
      img.onerror = function () {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('사진 파일을 읽지 못했어요'));
      };
      img.src = objectUrl;
    });
  }

  async function onImagePicked() {
    var file = imageFileEl && imageFileEl.files && imageFileEl.files[0];
    if (!file) return;
    uploading = true;
    if (saveBtn) saveBtn.disabled = true;
    if (imageStatus) imageStatus.textContent = '사진 올리는 중…';
    try {
      var blob = await resizeImage(file);
      var data = await api('/admin/images', {
        method: 'POST',
        headers: { 'Content-Type': blob.type },
        body: blob
      });
      setImage(data.url);
      if (imageStatus) imageStatus.textContent = '사진 올렸어요 (' + Math.round(blob.size / 1024) + 'KB).';
    } catch (err) {
      if (imageStatus) imageStatus.textContent = '사진을 올리지 못했어요: ' + err.message;
    } finally {
      uploading = false;
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  function paragraphs(text) {
    return String(text || '').split(/\n\s*\n/).map(function (s) { return s.trim(); }).filter(Boolean);
  }

  async function onSave(e) {
    e.preventDefault();
    if (uploading) return;
    if (formError) formError.hidden = true;
    var prices = {};
    var p200 = parseFloat($('apPrice200').value);
    var p400 = parseFloat($('apPrice400').value);
    var p1000 = parseFloat($('apPrice1000').value);
    if (p200 > 0) prices[200] = p200;
    if (p400 > 0) prices[400] = p400;
    if (p1000 > 0) prices[1000] = p1000;
    if (!$('apNameEn').value.trim()) { showFormError('영문 이름을 넣어 주세요.'); return; }
    if (!Object.keys(prices).length) { showFormError('가격을 하나 이상 넣어 주세요.'); return; }
    if (!imageUrl) { showFormError('원두 카드 사진을 골라 주세요.'); return; }
    var existing = editing ? findProduct(editing) : null;
    var compareAtPrices = {};
    if ($('apDiscount').checked) {
      Object.keys(prices).forEach(function (k) {
        // Keep a size's existing list price when its price didn't change
        // (older blends' list prices don't always follow the /0.9 rule).
        var keep = existing && existing.prices && existing.prices[k] === prices[k] &&
          existing.compareAtPrices && existing.compareAtPrices[k];
        compareAtPrices[k] = keep || compareAtFor(prices[k]);
      });
    }
    // Photos: the form's photo is the bean-card art (card1). Blends that
    // have real per-size bag photos (images.bags) keep them; any bag/main
    // photo that was just the old card art follows the new one.
    var oldCard = existing ? ((existing.images && existing.images.card1) || existing.image) : '';
    var images = existing && existing.images ? JSON.parse(JSON.stringify(existing.images)) : {};
    images.card1 = imageUrl;
    images.bags = images.bags || {};
    Object.keys(prices).forEach(function (k) {
      if (!images.bags[k] || images.bags[k] === oldCard) images.bags[k] = imageUrl;
    });
    var mainImage = existing && existing.image && existing.image !== oldCard ? existing.image : imageUrl;
    var product = {
      slug: editing || undefined,
      nameEn: $('apNameEn').value.trim(),
      nameKo: $('apNameKo').value.trim(),
      badge: existing ? existing.badge : 'special',
      line: existing ? existing.line : 'seasonal',
      color: existing ? existing.color : undefined,
      roastLevel: $('apRoast').value,
      cupNotes: $('apCupNotes').value.trim(),
      originEn: $('apOriginEn').value.trim(),
      originKo: existing ? existing.originKo : '',
      descEn: paragraphs($('apDescEn').value),
      descKo: paragraphs($('apDescKo').value),
      prices: prices,
      compareAtPrices: compareAtPrices,
      image: mainImage,
      images: images,
      soldOut: $('apSoldOut').checked,
      active: $('apActive').checked,
      sort: existing ? existing.sort : undefined
    };
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = '저장 중…'; }
    try {
      var data = await api('/admin/products/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product: product })
      });
      closeForm();
      await loadProducts();
      var slug = data.product && data.product.slug;
      if (statusEl) {
        statusEl.innerHTML = '저장했어요. 사이트에는 1분 안에 반영돼요. ' +
          (slug ? '<a href="product.html?blend=' + encodeURIComponent(slug) + '" target="_blank" rel="noopener" style="text-decoration:underline;">상품 페이지 열기</a>' : '');
      }
    } catch (err) {
      showFormError('저장하지 못했어요: ' + err.message);
    } finally {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = '저장하고 사이트에 올리기'; }
    }
  }

  if (imageFileEl) imageFileEl.addEventListener('change', onImagePicked);
  if (form) form.addEventListener('submit', onSave);
  var newBtn = $('apNewBtn');
  if (newBtn) newBtn.addEventListener('click', function () { openForm(null); });
  var cancelBtn = $('apCancelBtn');
  if (cancelBtn) cancelBtn.addEventListener('click', closeForm);
})();
