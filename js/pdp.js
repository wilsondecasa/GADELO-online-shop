// GADELO — product detail page renderer (product.html?blend=fighttonight)
(function(){
  function fmtUSD(n){ return '$' + n.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2}); }

  var BADGE_LABEL = { house: 'House Blend', premium: 'Premium Blend', flagship: 'Flagship Blend', special: 'Special Edition' };
  var ROAST_LABEL = { light: 'Light Roast', medium: 'Medium Roast', dark: 'Dark Roast' };
  var SIZE_PILL_LABEL = {
    200: {main: '7oz', sub: '(200g)'},
    400: {main: '14oz', sub: '(400g)'},
    1000: {main: '2.2lb', sub: '(1kg)'}
  };

  var params = new URLSearchParams(window.location.search);
  var slug = params.get('blend') || 'fighttonight';

  // 2026-12-08: products are managed in admin.html (DB) — wait for
  // js/products-remote.js to merge the DB copy in before rendering, for every
  // blend (the DB copy wins over products.js). It gives up after 4s.
  if(window.gadeloRemoteProducts){
    var rootWait = document.getElementById('pdpRoot');
    if(rootWait) rootWait.style.visibility = 'hidden';
    window.gadeloRemoteProducts.then(function(){
      if(rootWait) rootWait.style.visibility = '';
      initPdp(GADELO_PRODUCTS[slug]);
    });
  } else {
    initPdp(GADELO_PRODUCTS[slug]);
  }

  function initPdp(product){
  var root = document.getElementById('pdpRoot');
  var notFoundEl = document.getElementById('pdpNotFound');

  if(!product){
    if(root) root.style.display = 'none';
    if(notFoundEl){
      notFoundEl.style.display = 'block';
      notFoundEl.innerHTML = '<p>Blend not found. Back to <a href="index.html#blends" style="text-decoration:underline;">Our Coffee</a></p>';
    }
    return;
  }

  // SEO (2026-11-09) — product.html is one template rendered for every
  // blend via ?blend=<slug>, so the <head> tags written in the HTML are
  // only a generic fallback. This fills them in with the actual blend's
  // info as soon as we know which product loaded, so each blend reads as
  // its own page to Google (distinct title/description/canonical/OG +
  // Product structured data) instead of 8 identical-looking URLs. Keep
  // these element ids in sync with the ones product.html's <head> defines.
  function applySeo(p, slug){
    var siteUrl = 'https://www.gadelocoffeeroasters.com/';
    var pageUrl = siteUrl + 'product.html?blend=' + encodeURIComponent(slug);
    var title = p.nameEn + ' — Military Tribute Coffee Blend | GADELO Coffee Roasters';
    var rawDesc = (p.descEn && p.descEn[0]) || (p.nameEn + ' — specialty coffee from GADELO Coffee Roasters.');
    var desc = rawDesc.length > 160 ? rawDesc.slice(0, 157).replace(/\s+\S*$/, '') + '…' : rawDesc;
    var image = siteUrl + (p.images && p.images.card1 ? p.images.card1 : p.image || 'images/hero-poster.jpg');
    var lowestPrice = Math.min.apply(null, Object.keys(p.prices).map(function(k){ return p.prices[k]; }));

    document.title = title;
    var set = function(id, value){
      var el = document.getElementById(id);
      if(!el) return;
      if(el.tagName === 'LINK') el.setAttribute('href', value);
      else el.setAttribute('content', value);
    };

    set('seoDescription', desc);
    set('seoCanonical', pageUrl);
    set('seoOgTitle', title);
    set('seoOgDescription', desc);
    set('seoOgUrl', pageUrl);
    set('seoOgImage', image);
    set('seoTwitterTitle', title);
    set('seoTwitterDescription', desc);
    set('seoTwitterImage', image);

    var jsonLdEl = document.getElementById('seoProductJsonLd');
    if(jsonLdEl){
      jsonLdEl.textContent = JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: p.nameEn,
        image: image,
        description: desc,
        brand: { '@type': 'Brand', name: 'GADELO Coffee Roasters' },
        offers: {
          '@type': 'Offer',
          url: pageUrl,
          priceCurrency: 'USD',
          price: lowestPrice.toFixed(2),
          availability: 'https://schema.org/InStock'
        }
      });
    }
  }
  applySeo(product, slug);

  // Sizes this product actually sells, ascending (all 5 blends sell all 3
  // sizes as of 2026-09-22 — derived from the data so nothing here needed
  // to change when Freedom's 1kg size was added).
  var sizeKeys = Object.keys(product.prices).map(Number).sort(function(a, b){ return a - b; });

  // Gallery: a single actual product photo (the bag for the selected size) —
  // no bean-card marketing thumbnails, no clickable thumbnail strip. Picking a
  // size swaps the main photo directly (see selectSize()).
  var state = { size: sizeKeys[0] === 400 ? 400 : sizeKeys[0], qty: 1, mainSrc: null };
  if(sizeKeys.indexOf(400) !== -1) state.size = 400;

  function setMainImage(src){
    state.mainSrc = src;
    var mainPhoto = document.getElementById('pdpMainPhoto');
    if(mainPhoto){
      if(src){ mainPhoto.src = src; mainPhoto.hidden = false; }
      else { mainPhoto.hidden = true; mainPhoto.removeAttribute('src'); }
    }
  }

  function renderSizePills(){
    var wrap = document.getElementById('pdpSizeRow');
    if(!wrap) return;
    wrap.innerHTML = sizeKeys.map(function(sz){
      var label = SIZE_PILL_LABEL[sz] || {main: sz + 'g', sub: ''};
      return '<button class="pdp-pill pdp-size-opt' + (sz === state.size ? ' active' : '') + '" data-size="' + sz + '">' +
        label.main + ' <span class="pill-sub">' + label.sub + '</span></button>';
    }).join('');
    wrap.querySelectorAll('.pdp-size-opt').forEach(function(btn){
      btn.addEventListener('click', function(){
        selectSize(parseInt(btn.getAttribute('data-size'), 10));
      });
    });
  }

  function selectSize(size){
    state.size = size;
    document.querySelectorAll('.pdp-size-opt').forEach(function(b){
      b.classList.toggle('active', parseInt(b.getAttribute('data-size'), 10) === size);
    });
    var bagSrc = product.images && product.images.bags && product.images.bags[size];
    if(bagSrc) setMainImage(bagSrc);
    renderPrice();
  }

  function renderPrice(){
    var priceEl = document.getElementById('pdpPrice');
    if(!priceEl) return;
    var compare = product.compareAtPrices && product.compareAtPrices[state.size];
    var final = product.prices[state.size];
    var html = '';
    if(compare && compare > final){
      html += '<span class="pdp-price-compare">' + fmtUSD(compare) + '</span>';
      html += '<span class="pdp-price-final">' + fmtUSD(final) + '</span>';
      html += '<span class="discount-badge">Military 10% Off</span>';
    } else {
      html += '<span class="pdp-price-final">' + fmtUSD(final) + '</span>';
    }
    priceEl.innerHTML = html;
  }

  function render(){
    document.title = product.nameEn + ' — GADELO Coffee Roasters';

    document.querySelectorAll('.pdp-crumb-blend').forEach(function(el){
      el.textContent = product.nameEn;
    });

    document.querySelectorAll('.pdp-gallery-main').forEach(function(el){
      el.style.setProperty('--card-bg', product.color);
      el.classList.toggle('has-photo', !!(product.images && product.images.bags));
      el.classList.toggle('sold-out', !!product.soldOut);
    });
    var mainNameEn = document.getElementById('pdpMainNameEn');
    if(mainNameEn) mainNameEn.textContent = product.nameEn;

    var badgeText = BADGE_LABEL[product.badge] || product.badge;
    ['pdpBadge', 'pdpBadge2'].forEach(function(id){
      var el = document.getElementById(id);
      if(el) el.textContent = badgeText;
    });

    var roastBadge = document.getElementById('pdpRoastBadge');
    if(roastBadge && product.roastLevel){
      roastBadge.textContent = ROAST_LABEL[product.roastLevel] || product.roastLevel;
    }

    var infoEn = document.getElementById('pdpInfoNameEn');
    if(infoEn) infoEn.textContent = product.nameEn;

    var ratingEl = document.getElementById('pdpRating');
    if(ratingEl) ratingEl.textContent = '☆☆☆☆☆ No reviews yet — be the first';

    var originEl = document.getElementById('pdpOrigin');
    if(originEl) originEl.textContent = product.originEn;

    var descEl = document.getElementById('pdpDesc');
    if(descEl){
      descEl.innerHTML = product.descEn.map(function(p){ return '<p>' + p + '</p>'; }).join('');
    }

    var defaultBagSrc = product.images && product.images.bags && product.images.bags[state.size];
    setMainImage(defaultBagSrc || product.image || null);
    renderSizePills();
    renderPrice();

    var qtyEl = document.getElementById('pdpQtyValue');
    if(qtyEl) qtyEl.textContent = state.qty;
  }

  var qtyMinus = document.getElementById('pdpQtyMinus');
  var qtyPlus = document.getElementById('pdpQtyPlus');
  if(qtyMinus) qtyMinus.addEventListener('click', function(){ state.qty = Math.max(1, state.qty - 1); document.getElementById('pdpQtyValue').textContent = state.qty; });
  if(qtyPlus) qtyPlus.addEventListener('click', function(){ state.qty = Math.min(20, state.qty + 1); document.getElementById('pdpQtyValue').textContent = state.qty; });

  var addBtn = document.getElementById('pdpAddBtn');
  if(addBtn && product.soldOut){
    addBtn.disabled = true;
    addBtn.textContent = 'Sold Out';
  }
  if(addBtn){
    addBtn.addEventListener('click', function(){
      if(product.soldOut) return;
      window.gadeloCart.add({
        slug: product.slug,
        nameEn: product.nameEn,
        sizeKey: state.size,
        sizeLabel: window.gadeloCartStore.sizeLabel(state.size),
        qty: state.qty,
        unitPrice: product.prices[state.size],
        color: product.color,
        image: product.image
      });
      window.gadeloCart.open();
    });
  }

  render();
  }
})();
