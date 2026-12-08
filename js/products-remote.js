// GADELO — products added from admin.html (2026-12-08, 3단계).
//
// js/products.js still holds every blend that was launched in code. Blends
// added later through admin.html's "Products" tab live in the Worker's D1
// database instead; this file fetches them (GET /products), merges them
// into GADELO_PRODUCTS, and on the homepage appends a card for each one to
// #blendGrid. window.gadeloRemoteProducts is a promise that resolves once
// that merge is done (or failed — it never rejects), so pdp.js can wait on
// it for a ?blend= slug that isn't in products.js.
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
    var art = p.image
      ? '<img class="blend-art-photo" src="' + esc(p.image) + '" alt="' + esc(p.nameEn) + '">'
      : '';
    return '' +
      '<a class="blend-art-link" href="' + href + '">' +
        '<div class="blend-art' + (p.image ? ' has-photo' : '') + '" style="--card-bg:' + esc(p.color || '#4B3A2A') + ';">' +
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

  function addCards(list) {
    var grid = document.getElementById('blendGrid');
    if (!grid) return;
    list.forEach(function (p) {
      if (grid.querySelector('.blend-card[data-slug="' + p.slug + '"]')) return;
      var card = document.createElement('article');
      card.className = 'blend-card';
      card.setAttribute('data-slug', p.slug);
      card.innerHTML = cardHtml(p);
      grid.appendChild(card);
      if (typeof window.gadeloBindBlendCard === 'function') window.gadeloBindBlendCard(card);
    });
  }

  window.gadeloRemoteProducts = fetch(API_BASE + '/products')
    .then(function (res) { return res.ok ? res.json() : { products: [] }; })
    .then(function (data) {
      if (typeof GADELO_PRODUCTS === 'undefined') return [];
      var list = (data.products || []).filter(function (p) {
        return p && p.slug && p.prices && !GADELO_PRODUCTS[p.slug];
      }).map(normalize);
      list.forEach(function (p) { GADELO_PRODUCTS[p.slug] = p; });
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { addCards(list); });
      } else {
        addCards(list);
      }
      return list;
    })
    .catch(function () { return []; });
})();
