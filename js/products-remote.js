// GADELO — products managed in admin.html (2026-12-08, 3단계).
//
// Every blend now lives in the Worker's D1 database and is edited in
// admin.html's "Products" tab (the blends that were launched in code were
// copied in too). This file fetches them (GET /products) and makes them win
// over js/products.js, which stays only as a fallback if the Worker can't be
// reached:
//   - GADELO_PRODUCTS[slug] is replaced by the DB copy;
//   - on the homepage, each built-in card is re-rendered from the DB copy,
//     new blends get a card appended to #blendGrid, and blends hidden in
//     admin (`hidden` list) lose their card;
//   - seasonal banner prices are refreshed from the DB copy.
// window.gadeloRemoteProducts resolves once that's done (or after a 4s
// timeout / on error — it never rejects), so pdp.js can wait on it.
//
// Load order: after products.js, before app.js/pdp.js.
(function () {
  var API_BASE = 'https://divine-recipe-157e.gadelo.workers.dev';
  var BADGE_LABEL = { house: 'House Blend', premium: 'Premium Blend', flagship: 'Flagship Blend', special: 'Special Edition' };
  var ROAST_LABEL = { light: 'Light Roast', medium: 'Medium Roast', dark: 'Dark Roast' };
  var SIZE_LABEL = { 200: ['7oz', '(200g)'], 400: ['14oz', '(400g)'], 1000: ['2.2lb', '(1kg)'] };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // Admin-typed text is plain text — escape it once here so pdp.js (which
  // writes descEn paragraphs as HTML) can treat it like products.js data.
  function normalize(p) {
    var out = {};
    Object.keys(p).forEach(function (k) { out[k] = p[k]; });
    out.descEn = (p.descEn || []).map(esc);
    out.descKo = (p.descKo || []).map(esc);
    out.fromAdmin = true;
    return out;
  }

  function cardHtml(p) {
    var sizes = Object.keys(p.prices || {}).map(Number).sort(function (a, b) { return a - b; });
    var activeSize = sizes.indexOf(400) !== -1 ? 400 : sizes[0];
    var href = 'product.html?blend=' + encodeURIComponent(p.slug);
    var artSrc = (p.images && p.images.card1) || p.image;
    var art = artSrc
      ? '<img class="blend-art-photo" src="' + esc(artSrc) + '" alt="' + esc(p.nameEn) + '">'
      : '';
    return '' +
      '<a class="blend-art-link" href="' + href + '">' +
        '<div class="blend-art' + (artSrc ? ' has-photo' : '') + '" style="--card-bg:' + esc(p.color || '#4B3A2A') + ';">' +
          art +
          '<span class="mark">' + esc(BADGE_LABEL[p.badge] || 'Special Edition') + '</span>' +
          '<div><div class="name-en">' + esc(p.nameEn) + '</div></div>' +
        '</div>' +
      '</a>' +
      '<div class="blend-body">' +
        '<a class="blend-name-link" href="' + href + '">' + esc(p.nameEn) + '</a>' +
        '<div class="roast-tag">' + esc(ROAST_LABEL[p.roastLevel] || '') + '</div>' +
        (p.cupNotes ? '<div class="blend-origin"><span style="color:var(--brass-dark);">Cup Notes:</span> ' + esc(p.cupNotes) + '</div>' : '') +
        '<div class="size-select">' +
          sizes.map(function (sz) {
            var l = SIZE_LABEL[sz] || [sz + 'g', ''];
            return '<div class="size-opt' + (sz === activeSize ? ' active' : '') + '" data-size="' + sz + '">' +
              l[0] + ' <span class="size-sub">' + l[1] + '</span></div>';
          }).join('') +
        '</div>' +
        '<div class="price-row">' +
          '<span class="price"></span>' +
          '<button class="add-btn">Add to Cart</button>' +
        '</div>' +
      '</div>';
  }

  function fmtUSD(n) { return '$' + Number(n).toFixed(2); }

  // Which bag size each seasonal banner's hard-coded price is for (some show
  // 200g, some 400g) — worked out from products.js BEFORE the DB copy
  // replaces it, so the refreshed price stays on the same size.
  var bannerSize = {};
  var builtInPrices = {};
  if (typeof GADELO_PRODUCTS !== 'undefined') {
    Object.keys(GADELO_PRODUCTS).forEach(function (k) { builtInPrices[k] = GADELO_PRODUCTS[k].prices || {}; });
  }
  function rememberBannerSizes() {
    document.querySelectorAll('section.seasonal-feature[id^="seasonal-"]').forEach(function (sec) {
      var slug = sec.id.slice('seasonal-'.length);
      var prices = builtInPrices[slug];
      var finalEl = sec.querySelector('.price-final');
      if (!prices || !finalEl) return;
      var shown = parseFloat(finalEl.textContent.replace(/[^0-9.]/g, ''));
      Object.keys(prices).forEach(function (k) {
        if (Math.abs(prices[k] - shown) < 0.005) bannerSize[slug] = Number(k);
      });
    });
  }

  function applyToPage(list, hidden) {
    var grid = document.getElementById('blendGrid');
    if (grid) {
      hidden.forEach(function (slug) {
        var old = grid.querySelector('.blend-card[data-slug="' + slug + '"]');
        if (old) old.parentNode.removeChild(old);
      });
      list.forEach(function (p) {
        // A fresh element (not innerHTML on the old one) so the listeners
        // app.js attached to the hard-coded card go away with it.
        var card = document.createElement('article');
        card.className = 'blend-card';
        card.setAttribute('data-slug', p.slug);
        card.innerHTML = cardHtml(p);
        var old = grid.querySelector('.blend-card[data-slug="' + p.slug + '"]');
        if (old) old.parentNode.replaceChild(card, old);
        else grid.appendChild(card);
        if (typeof window.gadeloBindBlendCard === 'function') window.gadeloBindBlendCard(card);
      });
    }
    // Seasonal banner(s) under the hero: <section id="seasonal-<slug>">
    // with a hard-coded price — refresh it from the DB price for the same
    // size the banner showed.
    document.querySelectorAll('section.seasonal-feature[id^="seasonal-"]').forEach(function (sec) {
      var slug = sec.id.slice('seasonal-'.length);
      var p = GADELO_PRODUCTS[slug];
      var priceEl = sec.querySelector('.price');
      if (!p || !p.fromAdmin || !priceEl) return;
      var size = bannerSize[slug];
      if (!p.prices[size]) size = p.prices[400] ? 400 : Number(Object.keys(p.prices)[0]);
      var compare = p.compareAtPrices && p.compareAtPrices[size];
      priceEl.innerHTML = (compare && compare > p.prices[size] ? '<span class="price-compare">' + fmtUSD(compare) + '</span>' : '') +
        '<span class="price-final">' + fmtUSD(p.prices[size]) + '</span>';
    });
  }

  var fetched = fetch(API_BASE + '/products')
    .then(function (res) { return res.ok ? res.json() : { products: [] }; })
    .then(function (data) {
      if (typeof GADELO_PRODUCTS === 'undefined') return [];
      var list = (data.products || []).filter(function (p) {
        return p && p.slug && p.prices && Object.keys(p.prices).length;
      }).map(normalize);
      var hidden = (data.hidden || []).filter(function (slug) { return typeof slug === 'string'; });
      hidden.forEach(function (slug) { delete GADELO_PRODUCTS[slug]; });
      list.forEach(function (p) { GADELO_PRODUCTS[p.slug] = p; });
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { rememberBannerSizes(); applyToPage(list, hidden); });
      } else {
        rememberBannerSizes();
        applyToPage(list, hidden);
      }
      return list;
    })
    .catch(function () { return []; });

  // Never keep a page waiting more than 4s on the Worker — pdp.js falls
  // back to products.js data then.
  window.gadeloRemoteProducts = Promise.race([
    fetched,
    new Promise(function (resolve) { setTimeout(function () { resolve([]); }, 4000); })
  ]);
})();
