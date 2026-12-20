// GADELO Coffee Roasters — PayPal v6 backend (Cloudflare Worker)
//
// The GADELO website itself stays a plain static site (GitHub Pages, no
// change there). This one small file is the only "server" GADELO needs — it
// exists purely because PayPal's v6 SDK requires order creation + capture to
// happen server-side (never in the browser, where a shopper could tamper
// with the price). It has exactly two jobs:
//
//   POST /create-order   — re-prices the cart from the list below (never
//                            trusts whatever the browser sends) and asks
//                            PayPal to create the order.
//   POST /capture-order  — captures a previously-approved order once the
//                            shopper finishes paying.
//
// See README.md in this same folder for the step-by-step deploy guide.
//
// ---------------------------------------------------------------------------
// Required Worker variables (Cloudflare dashboard → your Worker → Settings →
// Variables and Secrets):
//   PAYPAL_CLIENT_ID       Environment Variable — same Client ID already used
//                           on the website.
//   PAYPAL_CLIENT_SECRET   Secret (click "Encrypt") — from the SAME PayPal
//                           app as the Client ID. Never put this in the
//                           website's own code, only here.
//   PAYPAL_API_BASE        Environment Variable —
//                             sandbox (testing): https://api-m.sandbox.paypal.com
//                             live (real money):  https://api-m.paypal.com
//   ALLOWED_ORIGIN          Environment Variable — the exact address of the
//                           GADELO website, e.g. https://yourname.github.io
//                           (no trailing slash). Use * only while testing.
//
// 2026-11-02 (1단계 — admin order list) additions:
//   DB                     D1 Database binding, name MUST be exactly "DB" —
//                           Settings → Bindings → Add → D1 Database. Run the
//                           schema in paypal-worker/schema.sql against it
//                           once (D1 database page → Console tab) before
//                           deploying this file. If DB isn't bound, order
//                           history is just silently skipped — payments
//                           still work fine either way, this is additive.
//   ADMIN_PASSWORD          Secret — the password admin.html's login screen
//                           checks against. Pick something you don't use
//                           anywhere else; this is the only thing standing
//                           between the public internet and your order list.
//   ADMIN_SESSION_SECRET    Secret — a long random string (40+ characters is
//                           plenty) used to sign admin login tokens. Not a
//                           password anyone types — generate it once
//                           (anything random works) and never share it.
//
// 2026-11-09 (2단계 — 회원가입/로그인) additions:
//   No new Cloudflare Secret needed — customer login tokens are signed with
//   the SAME ADMIN_SESSION_SECRET above (see "ACCOUNT TOKENS" section). A
//   signed token carries a "typ" claim ('admin' vs 'customer') so the two
//   kinds can never be mixed up or used on each other's routes, even though
//   they share one signing key. The `customers` table this phase needs is
//   in the same paypal-worker/schema.sql file as `orders` — re-run that
//   file in the D1 Console (it's all IF NOT EXISTS, safe to re-run).
// ---------------------------------------------------------------------------

// Keep this price table in sync with js/products.js on the website. This is
// intentionally a SEPARATE copy — the whole point is that this Worker is the
// one place prices can't be tampered with by editing the browser, so it must
// not simply trust numbers the website sends it.
// Prices here are the Military & Family discount prices (10% off list) —
// this is what's actually charged everywhere, matching js/products.js'
// `prices` field (NOT `compareAtPrices`, which is only the crossed-out
// list price shown on the site for comparison).
// 2026-09-22: confirmed launch pricing — was replaced wholesale (all 5
// blends, all sizes), not a partial tweak, so review the whole block below
// rather than diffing individual numbers. Freedom also gained a 1000/1kg
// size this round (see js/products.js' matching comment).
const PRODUCTS = {
  fighttonight: { name: 'Fight Tonight', prices: { 200: 12.59, 400: 22.49, 1000: 30.59 } },
  unclesam: { name: 'Uncle Sam', prices: { 200: 12.59, 400: 22.49, 1000: 30.59 } },
  freedom: { name: 'Freedom', prices: { 200: 13.49, 400: 23.39, 1000: 31.49 } },
  india: { name: 'Indian Head', prices: { 200: 9.89, 400: 17.99, 1000: 22.49 } },
  goodwill: { name: 'Roll Out', prices: { 200: 12.59, 400: 19.79, 1000: 35.09 } },
  // 2026-10-12: two Special Edition blends, 200g/400g only (no 1000 key —
  // intentional, these don't sell 1kg). Prices mirror js/products.js —
  // see that file's "PRICE NOTE" comment on each entry: these are a
  // provisional estimate (조나단 gave Korean/Naver cost data, not a
  // confirmed USD figure), not a locked-in number. Update both files
  // together if the price changes, same as any other product.
  // 2026-10-28: discontinued, website only (SmartStore listing untouched —
  // see js/products.js' matching comment on the halloween entry). soldOut
  // is enforced below in buildPurchaseUnit() so a checkout can't go through
  // even if a cached page, bookmark, or direct API call tries to buy it —
  // the front-end disabling the button is not enough on its own.
  halloween: { name: 'Halloween Shock and Fear', prices: { 200: 17.99, 400: 26.99 }, soldOut: true },
  alwaysprepared: { name: 'Always Prepared', prices: { 200: 17.09, 400: 24.29 } },
  // 2026-10-28: added alongside the js/products.js entry — see that file's
  // "PRICE NOTE" comment on frozenchosin for how these were estimated
  // (provisional, not yet confirmed by 조나단).
  frozenchosin: { name: 'Frozen Chosin', prices: { 200: 15.29, 400: 22.49 } },
  // 2026-11-30: added alongside the js/products.js entry — see that file's
  // "PRICE NOTE" comment on christmasapplepie for how these were estimated
  // (200g mirrors a real confirmed KRW price; 400g is this site's own
  // estimate since SmartStore doesn't sell a 400g bag of this blend —
  // provisional, not yet confirmed by 조나단).
  christmasapplepie: { name: 'Christmas Apple Pie', prices: { 200: 17.99, 400: 26.99 } }
};
const SIZE_LABEL = { 200: '7.05 oz (200g)', 400: '14.11 oz (400g)', 1000: '2.20 lb (1kg)' };
const DOMESTIC_FEE = 4.0;
const FREE_SHIP_THRESHOLD = 50;

// ---------------------------------------------------------------------------
// International (APO/FPO) shipping — added 2026-09-14. Mirrors
// js/cart-store.js on the website EXACTLY (region list, zone assignment,
// weight-tier table) for the same reason PRODUCTS above is a separate copy:
// this Worker must compute the real charge itself, never trust a shipping
// fee sent by the browser. See project doc
// "gadelo-해외-apo-배송-확장-스펙.md" — these per-kg rates are a draft
// pending official 우체국 EMS rate verification, and the >5kg cutoff below
// is enforced here too (not just in the front-end) as defense in depth.
const SIZE_WEIGHT_KG = { 200: 0.2, 400: 0.4, 1000: 1.0 };
const REGION_ZONE = { japan_mainland: 'ZONE_1', okinawa: 'ZONE_1', hawaii: 'ZONE_2', guam: 'ZONE_2' };
// Korea deliberately has no zone entry above — Korea CAMP orders are priced
// like domestic (Off-Post) delivery instead (flat fee / free over $50, no
// weight cap, no manual-quote requirement). See isKoreaRegion() below.
function isKoreaRegion(region) {
  return region === 'korea';
}
// PayPal shipping address admin_area_1 for each region. APO/FPO mail is US
// domestic mail even for OCONUS bases (country_code stays 'US'), addressed
// with the Armed Forces Pacific state code 'AP'. Hawaii is a literal US
// state ('HI'), not APO/FPO. Korea is never APO/FPO — it always ships as a
// plain Korean address ('KR'), regardless of what the shopper writes.
const REGION_ADMIN_AREA = { japan_mainland: 'AP', okinawa: 'AP', hawaii: 'HI', guam: 'AP' };
// Host-country code for an OFF-base (local, non-APO/FPO) address. Guam is a
// US territory but keeps its own ISO country code ('GU') for a real local
// Guam address; Japan mainland/Okinawa addresses off-base are genuinely
// Japanese addresses.
const REGION_OFFBASE_COUNTRY = { japan_mainland: 'JP', okinawa: 'JP', guam: 'GU' };
// 2026-09-21 (12차): the structured on-base/off-base/Hawaii/Post-Box forms
// were replaced site-wide with a single free-text delivery-address box (see
// project doc "gadelo-모바일-최적화-및-배포전-점검.md", 12차 section). This
// Worker no longer receives body.residency or any of the old structured
// address fields (a.street/a.city/a.box/a.apoCode/a.pscCmr/...) — only
// body.address = { name, phone, email, text }. Country code / APO-style
// addressing was inferred from the free text itself:
//   - Korea            → always 'KR' (never APO/FPO).
//   - Hawaii           → always 'US' / admin_area_1 'HI' (real US state).
//   - Japan/Okinawa/Guam → the shopper's own text was scanned for the words
//     "APO" or "FPO"; a match meant on-base (US military mail, country_code
//     'US', admin_area_1 from REGION_ADMIN_AREA, admin_area_2 'APO'), no
//     match meant a genuine local host-country address
//     (REGION_OFFBASE_COUNTRY).
//
// 2026-11-02: checkout.html/checkout.js replaced the "just mention APO/FPO
// somewhere" free-text approach with an explicit yes/no question the
// shopper answers on-screen ("can this address get door delivery, or do you
// need a Post Box") — see the dated comment above #cartAddressIntl in
// checkout.html. The answer now arrives as body.address.deliveryType
// ('home' | 'postbox'), which this Worker trusts directly instead of
// pattern-matching the text. Korea is included now too (조나단 요청) — a
// Korea Post Box answer still ships as a plain 'KR' address (Korea was
// never APO/FPO to begin with; this only changes what goes in the address
// line). The old APO_FPO_PATTERN scan stays below as a fallback ONLY for a
// stale cached client that predates this change and never sends
// deliveryType at all.
const APO_FPO_PATTERN = /\b(APO|FPO)\b/i;
// Best-effort US-style postal code extraction from the free-text address —
// used only when present; PayPal's create-order call does not require it.
const POSTAL_CODE_PATTERN = /\b\d{5}(-\d{4})?\b/;
// Total-order-weight tiers (kg cap, USD fee) — first tier whose cap the
// order fits under wins. This is NOT a per-item sum. null past the last
// tier (>5kg) means "manual quote required" — create-order must fail.
//
// 2026-09-14: priced at ~80% of the original 우체국 EMS-estimate draft
// (사장님 결정 — charge under the estimate for now, then true up rates
// once real packages have actually been mailed to each zone). MUST stay in
// sync with js/cart-store.js's copy of this same table.
const SHIPPING_TIERS = {
  ZONE_1: [
    [0.4, 13.99], [0.8, 14.99], [1.0, 14.99], [1.2, 15.99],
    [1.6, 16.99], [2.0, 17.99], [2.4, 18.99], [3.0, 20.99],
    [4.0, 22.99], [5.0, 25.99]
  ],
  ZONE_2: [
    [0.4, 17.99], [0.8, 19.99], [1.0, 21.99], [1.2, 22.99],
    [1.6, 25.99], [2.0, 28.99], [2.4, 31.99], [3.0, 36.99],
    [4.0, 44.99], [5.0, 52.99]
  ]
};
function intlShippingFee(zone, weightKg) {
  const tiers = SHIPPING_TIERS[zone];
  if (!tiers) return null;
  for (const [capKg, fee] of tiers) {
    if (weightKg <= capKg) return fee;
  }
  return null; // over 5kg — manual quote required, no automatic fee
}

function corsHeaders(env) {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
    // 2026-11-02: GET added for /admin/orders, Authorization added for the
    // admin page's "Bearer <token>" header — see the ADMIN AUTH section.
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Content-Type': 'application/json'
  };
}

function jsonResponse(data, status, env) {
  return new Response(JSON.stringify(data), { status: status || 200, headers: corsHeaders(env) });
}

async function getAccessToken(env) {
  const basic = btoa(env.PAYPAL_CLIENT_ID + ':' + env.PAYPAL_CLIENT_SECRET);
  const res = await fetch(env.PAYPAL_API_BASE + '/v1/oauth2/token', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + basic,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: 'grant_type=client_credentials'
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error('PayPal auth failed (' + res.status + '): ' + text);
  }
  const data = await res.json();
  return data.access_token;
}

// Rebuilds the order entirely from PRODUCTS above + the fulfillment choice —
// the only things trusted from the browser are which slugs/sizes/quantities
// were picked and (for delivery) the address to ship to, never a price.
function buildPurchaseUnit(body, dbProducts) {
  const cart = Array.isArray(body.items) ? body.items : [];
  if (cart.length === 0) throw new Error('Cart is empty');

  const items = [];
  let subtotal = 0;
  let totalWeightKg = 0;
  cart.forEach(function (line) {
    // 2026-12-08: products added from admin.html live in D1 (see PRODUCT
    // ADMIN section) and are checked first; the hard-coded PRODUCTS table
    // above still covers every blend that was launched in code.
    const product = (dbProducts && dbProducts[line.slug]) || PRODUCTS[line.slug];
    const sizeKey = Number(line.sizeKey);
    if (!product || !product.prices[sizeKey]) {
      throw new Error('Unknown product: ' + line.slug + ' / ' + line.sizeKey);
    }
    if (product.hidden) {
      throw new Error(product.name + ' is no longer available.');
    }
    if (product.soldOut) {
      throw new Error(product.name + ' is sold out.');
    }
    const qty = Math.max(1, Math.min(20, parseInt(line.qty, 10) || 1));
    const unitPrice = product.prices[sizeKey];
    subtotal += unitPrice * qty;
    totalWeightKg += (SIZE_WEIGHT_KG[sizeKey] || 0) * qty;
    items.push({
      name: (product.name + ' — ' + (SIZE_LABEL[sizeKey] || sizeKey)).slice(0, 127),
      unit_amount: { currency_code: 'USD', value: unitPrice.toFixed(2) },
      quantity: String(qty)
    });
  });

  // Only 'domestic' (Korea) and 'international' (APO/FPO) are recognized —
  // anything else from the browser falls back to domestic. Only the item
  // picks + fulfillment/region CHOICE are trusted from the browser; the
  // price for either path is always computed here, never sent by the client.
  const fulfillment = body.fulfillment === 'international' ? 'international' : 'domestic';

  let shipping;
  let zone = null;
  const region = fulfillment === 'international' ? String(body.region || '') : '';
  if (fulfillment === 'international') {
    if (isKoreaRegion(region)) {
      // Korea CAMP delivery is priced exactly like Off-Post (domestic)
      // delivery — flat fee, free over the same threshold, no weight cap,
      // no manual-quote requirement.
      shipping = subtotal >= FREE_SHIP_THRESHOLD ? 0 : DOMESTIC_FEE;
    } else {
      zone = REGION_ZONE[region];
      if (!zone) throw new Error('Invalid or missing international shipping region: ' + region);
      const fee = intlShippingFee(zone, totalWeightKg);
      if (fee == null) {
        throw new Error(
          'Order weight (' + totalWeightKg.toFixed(2) + 'kg) is over the 5kg automatic shipping limit — manual quote required, contact GADELO before ordering'
        );
      }
      shipping = fee;
    }
  } else {
    shipping = subtotal >= FREE_SHIP_THRESHOLD ? 0 : DOMESTIC_FEE;
  }
  const total = subtotal + shipping;

  const purchaseUnit = {
    amount: {
      currency_code: 'USD',
      value: total.toFixed(2),
      breakdown: {
        item_total: { currency_code: 'USD', value: subtotal.toFixed(2) },
        shipping: { currency_code: 'USD', value: shipping.toFixed(2) }
      }
    },
    items: items,
    description:
      fulfillment === 'international'
        ? 'GADELO Coffee Roasters order (CAMP delivery — ' + (isKoreaRegion(region) ? 'Korea' : zone) + ')'
        : 'GADELO Coffee Roasters order (Korea domestic delivery)'
  };

  if (fulfillment === 'domestic' && body.address) {
    const a = body.address;
    purchaseUnit.shipping = {
      type: 'SHIPPING',
      name: { full_name: String(a.name || '').slice(0, 300) },
      address: {
        address_line_1: String(a.line1 || '').slice(0, 300),
        address_line_2: a.line2 ? String(a.line2).slice(0, 300) : undefined,
        admin_area_2: String(a.city || '').slice(0, 120),
        postal_code: String(a.zip || '').slice(0, 60),
        country_code: 'KR'
      }
    };
  } else if (fulfillment === 'international' && body.address) {
    // 2026-09-21 (12차): the site's structured on-base/off-base/Hawaii/
    // Post-Box sub-forms were replaced with one free-text address box —
    // see the APO_FPO_PATTERN / POSTAL_CODE_PATTERN comment above. Only
    // body.address = { name, phone, email, text } arrives now.
    const a = body.address;
    const freeText = String(a.text || '').trim();
    const addrLines = freeText
      .split(/\r?\n/)
      .map(function (l) { return l.trim(); })
      .filter(Boolean);
    const addressLine1 = addrLines.length ? addrLines[0].slice(0, 300) : 'Address not provided';
    const addressLine2 = addrLines.length > 1 ? addrLines.slice(1).join(', ').slice(0, 300) : undefined;
    const postalMatch = freeText.match(POSTAL_CODE_PATTERN);
    const postalCode = postalMatch ? postalMatch[0].slice(0, 60) : undefined;

    let countryCode;
    let adminArea1;
    let adminArea2;
    if (isKoreaRegion(region)) {
      countryCode = 'KR';
    } else if (region === 'hawaii') {
      countryCode = 'US';
      adminArea1 = 'HI';
    } else {
      // 2026-11-02: trust the shopper's explicit on-screen answer when the
      // front-end sends one; only fall back to scanning the text for
      // "APO"/"FPO" for a stale cached client from before this field
      // existed. See the dated comment above APO_FPO_PATTERN.
      const isOnBase = a.deliveryType === 'home' || a.deliveryType === 'postbox'
        ? a.deliveryType === 'postbox'
        : APO_FPO_PATTERN.test(freeText);
      if (isOnBase) {
        countryCode = 'US';
        adminArea1 = REGION_ADMIN_AREA[region] || undefined;
        adminArea2 = 'APO';
      } else {
        countryCode = REGION_OFFBASE_COUNTRY[region] || 'US';
      }
    }

    purchaseUnit.shipping = {
      type: 'SHIPPING',
      name: { full_name: String(a.name || '').slice(0, 300) },
      address: {
        address_line_1: addressLine1,
        address_line_2: addressLine2,
        admin_area_1: adminArea1,
        admin_area_2: adminArea2,
        postal_code: postalCode,
        country_code: countryCode
      }
    };
  }

  return purchaseUnit;
}

// ---------------------------------------------------------------------------
// ORDER STORAGE (D1) — added 2026-11-02, 1단계 (주문 관리자). Every order is
// written to D1 twice: once as 'pending' right after PayPal confirms order
// CREATION (so even an abandoned/never-paid checkout is visible — useful on
// its own), then flipped to 'paid' once capture actually succeeds. Both
// writes are best-effort: if D1 isn't bound yet (env.DB missing) or a write
// throws, we log and move on rather than fail a real customer's checkout
// over our own order-history feature. Schema: paypal-worker/schema.sql —
// run it against the D1 database once (Console tab) before relying on this.
// ---------------------------------------------------------------------------
async function insertPendingOrder(env, body, purchaseUnit, paypalOrderId) {
  if (!env.DB) return;
  const a = body.address || {};
  await env.DB.prepare(
    `INSERT INTO orders
      (paypal_order_id, status, customer_name, customer_phone, customer_email,
       fulfillment, region, camp_id, camp_other, delivery_type, shipping_text,
       items_json, subtotal, shipping_fee, total)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  )
    .bind(
      paypalOrderId,
      'pending',
      String(a.name || ''),
      String(a.phone || ''),
      String(a.email || ''),
      String(body.fulfillment || ''),
      String(body.region || ''),
      String(body.base || ''),
      String(body.baseOther || ''),
      String(a.deliveryType || ''),
      String(a.text || ''),
      JSON.stringify(purchaseUnit.items),
      Number(purchaseUnit.amount.breakdown.item_total.value),
      Number(purchaseUnit.amount.breakdown.shipping.value),
      Number(purchaseUnit.amount.value)
    )
    .run();
}

async function markOrderCaptured(env, paypalOrderId) {
  if (!env.DB) return;
  await env.DB.prepare(
    "UPDATE orders SET status = 'paid', captured_at = datetime('now') WHERE paypal_order_id = ?"
  )
    .bind(paypalOrderId)
    .run();
}

// ---------------------------------------------------------------------------
// ADMIN AUTH — added 2026-11-02, 1단계. One shared password (ADMIN_PASSWORD
// secret), not per-staff accounts — that's a later phase once real customer
// accounts exist too. A successful /admin/login gets back a signed, 12-hour
// token (HMAC-SHA256 over a JSON payload, using ADMIN_SESSION_SECRET) that
// admin.html stores in localStorage and sends back as
// "Authorization: Bearer <token>" on every /admin/* call — a bearer token
// instead of a cookie because the Worker (*.workers.dev) and the site
// (gadelocoffeeroasters.com) are different origins, which makes cross-site
// cookies needlessly fiddly for no real benefit here.
// ---------------------------------------------------------------------------
const ADMIN_TOKEN_TTL_SECONDS = 12 * 60 * 60; // 12 hours

function bufToBase64Url(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function base64UrlToBuf(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  const bin = atob(str);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}
async function hmacKey(env) {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env.ADMIN_SESSION_SECRET || ''),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}
// Generic signed-token pair, shared by admin AND customer sessions (see the
// 2026-11-09 doc comment up top) — `claims` carries whatever the caller
// needs (admin tokens: {typ:'admin'}; customer tokens: {typ:'customer',
// sub:<customer id>}) plus an `exp` this function adds itself.
async function signToken(env, claims, ttlSeconds) {
  const payload = JSON.stringify(Object.assign({}, claims, { exp: Math.floor(Date.now() / 1000) + ttlSeconds }));
  const payloadB64 = bufToBase64Url(new TextEncoder().encode(payload).buffer);
  const key = await hmacKey(env);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64));
  return payloadB64 + '.' + bufToBase64Url(sig);
}
// Returns the parsed claims object on success, or null if the signature is
// bad, the token is malformed, or it's expired. Callers check `typ`
// themselves — this function only verifies the signature and expiry.
async function verifyToken(env, token) {
  if (!token || typeof token !== 'string' || token.indexOf('.') === -1) return null;
  const [payloadB64, sigB64] = token.split('.');
  const key = await hmacKey(env);
  const expectedSig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64));
  if (bufToBase64Url(expectedSig) !== sigB64) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(base64UrlToBuf(payloadB64)));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch (e) {
    return null;
  }
}
function signAdminToken(env) {
  return signToken(env, { typ: 'admin' }, ADMIN_TOKEN_TTL_SECONDS);
}
function getBearerToken(request) {
  const header = request.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : '';
}
async function requireAdmin(request, env) {
  const claims = await verifyToken(env, getBearerToken(request));
  return !!claims && claims.typ === 'admin';
}
// Returns the logged-in customer's row id (a number), or null if the
// bearer token is missing/invalid/expired/not a customer token.
async function requireCustomer(request, env) {
  const claims = await verifyToken(env, getBearerToken(request));
  if (!claims || claims.typ !== 'customer' || !claims.sub) return null;
  return claims.sub;
}

async function handleAdminLogin(request, env) {
  const body = await request.json();
  const password = String(body.password || '');
  if (!env.ADMIN_PASSWORD || !password || password !== env.ADMIN_PASSWORD) {
    return jsonResponse({ error: 'invalid_credentials' }, 401, env);
  }
  const token = await signAdminToken(env);
  return jsonResponse({ token, expiresIn: ADMIN_TOKEN_TTL_SECONDS }, 200, env);
}

async function handleAdminOrders(request, env) {
  const authed = await requireAdmin(request, env);
  if (!authed) return jsonResponse({ error: 'unauthorized' }, 401, env);
  if (!env.DB) return jsonResponse({ error: 'database_not_configured' }, 500, env);

  const url = new URL(request.url);
  const status = url.searchParams.get('status'); // '' | 'paid' | 'pending'
  const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get('limit'), 10) || 100));

  let query = 'SELECT * FROM orders';
  const params = [];
  if (status) {
    query += ' WHERE status = ?';
    params.push(status);
  }
  query += ' ORDER BY created_at DESC LIMIT ?';
  params.push(limit);

  const result = await env.DB.prepare(query)
    .bind(...params)
    .all();
  return jsonResponse({ orders: result.results || [] }, 200, env);
}

// ---------------------------------------------------------------------------
// CUSTOMER ACCOUNTS (2단계 — 회원가입/로그인) — added 2026-11-09. Real
// customer accounts, separate from the single-shared-password admin login
// above. login.html and checkout.html's inline account section both call
// these routes through js/customer.js. Tokens use the same signToken/
// verifyToken pair as admin (typ:'customer', sub:<customer row id>), a
// 30-day TTL (much longer than admin's 12h — a shopper logging in once per
// visit would defeat the point of "remember my address"), and are stored by
// the front-end in localStorage under 'gadelo_customer_token', never a
// cookie — same cross-origin reasoning as the admin token.
//
// Passwords are never stored in plain text: PBKDF2-SHA256 (100,000
// iterations, a random 16-byte salt per account, via Web Crypto's
// crypto.subtle — no external bcrypt/argon2 library, since this Worker has
// no build step and can't pull npm dependencies) and compared with a
// constant-time check in verifyPassword() below.
// ---------------------------------------------------------------------------
const CUSTOMER_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const PBKDF2_ITERATIONS = 100000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// 아이디 (login ID) — 2026-11-09 추가: lowercased before storage/matching so
// it's effectively case-insensitive; email stays account/contact info only,
// it's no longer how a customer logs in.
const USERNAME_PATTERN = /^[a-z0-9_]{4,20}$/;

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}
function normalizeUsername(username) {
  return String(username || '').trim().toLowerCase();
}
async function hashPassword(password, saltBuf) {
  const salt = saltBuf || crypto.getRandomValues(new Uint8Array(16)).buffer;
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return { hash: bufToBase64Url(bits), salt: bufToBase64Url(salt) };
}
async function verifyPassword(password, storedHashB64, storedSaltB64) {
  const salt = base64UrlToBuf(storedSaltB64);
  const { hash } = await hashPassword(password, salt);
  // Constant-time-ish compare (fixed-length base64url strings from the same
  // hash function, so this leaks nothing a timing attack could use here).
  if (hash.length !== storedHashB64.length) return false;
  let diff = 0;
  for (let i = 0; i < hash.length; i++) diff |= hash.charCodeAt(i) ^ storedHashB64.charCodeAt(i);
  return diff === 0;
}

// Shape returned to the front-end for "the logged-in customer" — never the
// password hash/salt, and matches the field names checkout.js's auto-fill
// expects (see js/customer.js).
function customerRowToPublic(row) {
  return {
    id: row.id,
    username: row.username || '',
    email: row.email,
    name: row.name || '', // nickname (닉네임) — see the "name" column comment in schema.sql
    phone: row.phone || '',
    savedAddress: {
      region: row.saved_region || '',
      campId: row.saved_camp_id || '',
      campOther: row.saved_camp_other || '',
      deliveryType: row.saved_delivery_type || '',
      city: row.saved_city || '',
      address: row.saved_address || '',
      addressDetail: row.saved_address_detail || ''
    }
  };
}

async function handleCustomerSignup(request, env) {
  if (!env.DB) return jsonResponse({ error: 'database_not_configured' }, 500, env);
  const body = await request.json();
  const email = normalizeEmail(body.email);
  const username = normalizeUsername(body.username);
  const password = String(body.password || '');
  const nickname = String(body.nickname || '').trim().slice(0, 50);
  const phone = String(body.phone || '').trim().slice(0, 60);
  // Address at signup is optional and deliberately simple (region + one
  // address line + detail) — not the full checkout picker (camp/Post Box/
  // city). If given, it's saved as a 'home'-type saved address; checkout's
  // applyProfile() fills whatever's here and the shopper can still add/
  // change camp or switch to Post Box on their first real order.
  const addr = body.address && typeof body.address === 'object' ? body.address : null;

  if (!EMAIL_PATTERN.test(email)) return jsonResponse({ error: 'invalid_email' }, 400, env);
  if (!USERNAME_PATTERN.test(username)) return jsonResponse({ error: 'invalid_username' }, 400, env);
  if (password.length < 8) return jsonResponse({ error: 'password_too_short' }, 400, env);
  if (!nickname) return jsonResponse({ error: 'nickname_required' }, 400, env);
  if (!phone) return jsonResponse({ error: 'phone_required' }, 400, env);

  const existingEmail = await env.DB.prepare('SELECT id FROM customers WHERE email = ?').bind(email).first();
  if (existingEmail) return jsonResponse({ error: 'email_taken' }, 409, env);
  const existingUsername = await env.DB.prepare('SELECT id FROM customers WHERE username = ?').bind(username).first();
  if (existingUsername) return jsonResponse({ error: 'username_taken' }, 409, env);

  const { hash, salt } = await hashPassword(password);

  const savedRegion = addr && addr.region ? String(addr.region).slice(0, 40) : null;
  const savedAddress = addr && addr.address ? String(addr.address).trim().slice(0, 300) : null;
  const savedAddressDetail = addr && addr.addressDetail ? String(addr.addressDetail).trim().slice(0, 300) : null;
  const savedDeliveryType = savedRegion && savedAddress ? 'home' : null;

  const result = await env.DB.prepare(
    `INSERT INTO customers
       (email, username, password_hash, password_salt, name, phone,
        saved_region, saved_delivery_type, saved_address, saved_address_detail)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  )
    .bind(email, username, hash, salt, nickname, phone, savedRegion, savedDeliveryType, savedAddress, savedAddressDetail)
    .run();
  const customerId = result.meta && result.meta.last_row_id;

  const token = await signToken(env, { typ: 'customer', sub: customerId }, CUSTOMER_TOKEN_TTL_SECONDS);
  return jsonResponse(
    {
      token,
      customer: customerRowToPublic({
        id: customerId,
        email: email,
        username: username,
        name: nickname,
        phone: phone,
        saved_region: savedRegion,
        saved_delivery_type: savedDeliveryType,
        saved_address: savedAddress,
        saved_address_detail: savedAddressDetail
      })
    },
    200,
    env
  );
}

async function handleCustomerLogin(request, env) {
  if (!env.DB) return jsonResponse({ error: 'database_not_configured' }, 500, env);
  const body = await request.json();
  const username = normalizeUsername(body.username);
  const password = String(body.password || '');

  const row = await env.DB.prepare('SELECT * FROM customers WHERE username = ?').bind(username).first();
  if (!row) return jsonResponse({ error: 'invalid_credentials' }, 401, env);
  const ok = await verifyPassword(password, row.password_hash, row.password_salt);
  if (!ok) return jsonResponse({ error: 'invalid_credentials' }, 401, env);

  const token = await signToken(env, { typ: 'customer', sub: row.id }, CUSTOMER_TOKEN_TTL_SECONDS);
  return jsonResponse({ token, customer: customerRowToPublic(row) }, 200, env);
}

async function handleCustomerMe(request, env) {
  const customerId = await requireCustomer(request, env);
  if (!customerId) return jsonResponse({ error: 'unauthorized' }, 401, env);
  if (!env.DB) return jsonResponse({ error: 'database_not_configured' }, 500, env);

  const row = await env.DB.prepare('SELECT * FROM customers WHERE id = ?').bind(customerId).first();
  if (!row) return jsonResponse({ error: 'unauthorized' }, 401, env);
  return jsonResponse({ customer: customerRowToPublic(row) }, 200, env);
}

// Called by checkout.js right after a successful PayPal capture, when the
// shopper was logged in — saves exactly the address/contact info that
// order shipped to, so the NEXT order auto-fills from it. Partial-ish: any
// field left out of the request body keeps its previous saved value rather
// than being blanked out (COALESCE below), so a half-filled call never
// wipes out previously-saved info.
async function handleCustomerSaveAddress(request, env) {
  const customerId = await requireCustomer(request, env);
  if (!customerId) return jsonResponse({ error: 'unauthorized' }, 401, env);
  if (!env.DB) return jsonResponse({ error: 'database_not_configured' }, 500, env);

  const body = await request.json();
  await env.DB.prepare(
    `UPDATE customers SET
       name = COALESCE(?, name),
       phone = COALESCE(?, phone),
       saved_region = COALESCE(?, saved_region),
       saved_camp_id = COALESCE(?, saved_camp_id),
       saved_camp_other = COALESCE(?, saved_camp_other),
       saved_delivery_type = COALESCE(?, saved_delivery_type),
       saved_city = COALESCE(?, saved_city),
       saved_address = COALESCE(?, saved_address),
       saved_address_detail = COALESCE(?, saved_address_detail),
       updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(
      body.name != null ? String(body.name).slice(0, 200) : null,
      body.phone != null ? String(body.phone).slice(0, 60) : null,
      body.region != null ? String(body.region) : null,
      body.campId != null ? String(body.campId) : null,
      body.campOther != null ? String(body.campOther) : null,
      body.deliveryType != null ? String(body.deliveryType) : null,
      body.city != null ? String(body.city) : null,
      body.address != null ? String(body.address) : null,
      body.addressDetail != null ? String(body.addressDetail) : null,
      customerId
    )
    .run();
  return jsonResponse({ ok: true }, 200, env);
}

// ---------------------------------------------------------------------------
// PRODUCT ADMIN (3단계 — 어드민에서 원두 올리기) — added 2026-12-08.
// admin.html's "Products" tab adds/edits blends without touching code:
//   products        one row per blend; `data` is the same JSON shape as an
//                   entry in js/products.js (nameEn, prices, descEn, ...).
//   product_images  uploaded bean-card photos, base64 text, served back by
//                   GET /img/<id> with a 1-year immutable cache (ids are
//                   random, so a changed photo always gets a new URL).
// Both tables are created on first use (CREATE TABLE IF NOT EXISTS), so no
// manual D1 Console step is needed. The site reads GET /products (public,
// active rows only) through js/products-remote.js; create-order checks the
// same rows via loadDbPriceTable(), so a price saved in admin is the price
// PayPal charges. A DB slug may not reuse a slug from the hard-coded
// PRODUCTS table above, except through the one-time 'import' that moves a
// built-in blend into the DB (2026-12-08) — from then on the DB row wins
// over the hard-coded entry, both on the site and at checkout.
// ---------------------------------------------------------------------------
const PRODUCT_SIZES = [200, 400, 1000];

// One-time move of the blends that were launched in code (2026-12-08):
// a snapshot of js/products.js at the time of the move. seedBuiltIns()
// inserts any of these that the products table doesn't have yet (INSERT
// only, never an update), so after the first run the DB copy — edited in
// admin.html — is the only one that matters. Rows are never deleted from
// admin (only hidden), so a blend can't come back from this list by accident.
const BUILTIN_SEED = [
 {
  "slug": "fighttonight",
  "cupNotes": "Orange, milk chocolate, brown sugar, cashew",
  "nameEn": "Fight Tonight",
  "nameKo": "파이트 투나잇",
  "badge": "flagship",
  "roastLevel": "medium",
  "line": "core",
  "color": "#4B3A2A",
  "compareAtPrices": {
   "200": 13.99,
   "400": 24.99,
   "1000": 33.99
  },
  "prices": {
   "200": 12.59,
   "400": 22.49,
   "1000": 30.59
  },
  "images": {
   "card1": "images/products/fighttonight/card1.webp",
   "card2": "images/products/fighttonight/card2.webp",
   "bags": {
    "200": "images/products/fighttonight/bag-200.webp",
    "400": "images/products/fighttonight/bag-400.webp",
    "1000": "images/products/fighttonight/bag-1000.webp"
   }
  },
  "image": "images/products/fighttonight/bag-400.webp",
  "originEn": "Guatemala Waikan 55% · Indonesia Aceh Gayo 30% · India Mysore 15%",
  "originKo": "과테말라 와이칸 55% · 인도네시아 아체가요 30% · 인도 마이소르 15%",
  "descEn": [
   "Ready means ready — that's the whole idea. Fight Tonight opens bright with orange and milk chocolate, then settles into a brown sugar backbone with a whisper of cedar riding underneath. This is the mission-day cup: sharp enough to wake you up, smooth enough to finish before the brief starts.",
   "We donate beans to local firehouses. Always looking for the next unit to team up with."
  ],
  "descKo": [
   "준비됐다는 건 곧 준비됐다는 뜻입니다. 파이트 투나잇은 오렌지와 밀크초콜릿으로 산뜻하게 시작해 브라운슈가의 묵직함과 은은한 시더 향으로 이어집니다. 임무 당일 마시는 한 잔 — 정신을 깨우기에 충분히 날카롭고, 브리핑 전에 다 마시기에 충분히 부드럽습니다.",
   "지역 소방서에 원두를 후원하고 있습니다. 함께할 다음 부대를 항상 찾고 있습니다."
  ],
  "sort": 10
 },
 {
  "slug": "unclesam",
  "cupNotes": "Cedar, blackcurrant, brown sugar, walnut, pumpkin",
  "nameEn": "Uncle Sam",
  "nameKo": "엉클샘",
  "badge": "flagship",
  "roastLevel": "medium",
  "line": "core",
  "color": "#2F3B52",
  "compareAtPrices": {
   "200": 13.99,
   "400": 24.99,
   "1000": 33.99
  },
  "prices": {
   "200": 12.59,
   "400": 22.49,
   "1000": 30.59
  },
  "images": {
   "card1": "images/products/unclesam/card1.webp",
   "card2": "images/products/unclesam/card2.webp",
   "bags": {
    "200": "images/products/unclesam/bag-200.webp",
    "400": "images/products/unclesam/bag-400.webp",
    "1000": "images/products/unclesam/bag-1000.webp"
   }
  },
  "image": "images/products/unclesam/bag-400.webp",
  "originEn": "Indonesia Aceh Gayo 70% · Kenya 30%",
  "originKo": "인도네시아 아체가요 70% · 케냐 30%",
  "descEn": [
   "He's been pointing at you since 1917 — now he's pouring, too. Uncle Sam runs deep and dark, with a cedar backbone and a blackcurrant punch that hits harder than you'd expect from a coffee this smooth. Brown sugar and walnut close it out. Your country still needs you. At minimum, it needs you caffeinated.",
   "We donate beans to local firehouses. Always looking for the next unit to team up with."
  ],
  "descKo": [
   "1917년부터 당신을 가리켜온 그가, 이제는 커피도 따라줍니다. 엉클샘은 시더의 뼈대 위로 예상보다 강한 블랙커런트의 펀치가 깊고 진하게 흐르는 커피입니다. 브라운슈가와 월넛으로 마무리됩니다. 국가는 여전히 당신을 필요로 합니다. 최소한, 카페인은 채워야죠.",
   "지역 소방서에 원두를 후원하고 있습니다. 함께할 다음 부대를 항상 찾고 있습니다."
  ],
  "sort": 20
 },
 {
  "slug": "freedom",
  "cupNotes": "Tropical fruit, lemon-lime, cane sugar",
  "nameEn": "Freedom",
  "nameKo": "프리덤",
  "badge": "flagship",
  "roastLevel": "light",
  "line": "core",
  "color": "#7A2E2E",
  "compareAtPrices": {
   "200": 14.99,
   "400": 25.99,
   "1000": 34.99
  },
  "prices": {
   "200": 13.49,
   "400": 23.39,
   "1000": 31.49
  },
  "images": {
   "card1": "images/products/freedom/card1.webp",
   "card2": "images/products/freedom/card2.webp",
   "bags": {
    "200": "images/products/freedom/bag-200.webp",
    "400": "images/products/freedom/bag-400.webp",
    "1000": "images/products/freedom/bag-400.webp"
   }
  },
  "image": "images/products/freedom/bag-400.webp",
  "originEn": "Thailand 42.3% · Colombia 34.1% · Ethiopia 23.5%",
  "originKo": "태국 42.3% · 콜롬비아 34.1% · 에티오피아 23.5%",
  "descEn": [
   "Three nations, one cup, one debt that doesn't expire. Freedom blends beans from Thailand, Colombia, and Ethiopia — in the exact ratio their troops stood with Korea, back when it mattered most. Bright tropical fruit and lemon-lime up front, cane sugar sweetness to close. Drink it slow. Some things are worth remembering.",
   "A portion of every Freedom sale supports our ongoing fund for Korean War veterans.",
   "We donate beans to local firehouses. Always looking for the next unit to team up with."
  ],
  "descKo": [
   "세 나라, 한 잔의 커피, 만료되지 않는 하나의 빚. 프리덤은 태국·콜롬비아·에티오피아의 원두를, 가장 중요했던 순간 한국과 함께했던 각국 파병 비율 그대로 블렌딩했습니다. 트로피컬 프루트와 레몬라임의 산뜻함으로 시작해 케인슈가의 단맛으로 마무리됩니다. 천천히 드세요. 기억할 가치가 있는 것들이니까요.",
   "프리덤 판매금액의 일부는 참전용사 후원금으로 사용됩니다.",
   "지역 소방서에 원두를 후원하고 있습니다. 함께할 다음 부대를 항상 찾고 있습니다."
  ],
  "sort": 30
 },
 {
  "slug": "india",
  "cupNotes": "Cashew, malt, cream cheese, white chocolate, mandarin",
  "nameEn": "Indian Head",
  "nameKo": "인디언 헤드",
  "badge": "house",
  "roastLevel": "dark",
  "line": "core",
  "color": "#4B5330",
  "compareAtPrices": {
   "200": 10.99,
   "400": 19.99,
   "1000": 24.99
  },
  "prices": {
   "200": 9.89,
   "400": 17.99,
   "1000": 22.49
  },
  "images": {
   "card1": "images/products/india/card1.webp",
   "card2": "images/products/india/card2.webp",
   "bags": {
    "200": "images/products/india/bag-200.webp",
    "400": "images/products/india/bag-400.webp",
    "1000": "images/products/india/bag-1000.webp"
   }
  },
  "image": "images/products/india/bag-400.webp",
  "originEn": "India Arabica (Mysore) 65% · India Robusta (Kaapi Royale) 35%",
  "originKo": "인도 아라비카(마이소르) 65% · 인도 로부스타(카피로얄) 35%",
  "descEn": [
   "Named for the patch that's led the way since Korea, Indian Head is nutty, smooth, and built to last. Cashew and malt lay the groundwork, white chocolate keeps it easy-drinking, and a hit of red berry sneaks in at the end to remind you it's still got fight in it. Second to none, cup for cup.",
   "We donate beans to local firehouses. Always looking for the next unit to team up with."
  ],
  "descKo": [
   "한국전쟁 때부터 앞장서온 부대 마크에서 이름을 딴 인디언 헤드는 넛티하고 부드러우며 오래 가는 맛을 자랑합니다. 캐슈넛과 몰트가 기본을 잡고, 화이트초콜릿이 편안한 목넘김을 더하며, 마지막엔 레드베리가 살짝 스치며 여전한 존재감을 남깁니다. 어디에도 뒤지지 않는 한 잔입니다.",
   "지역 소방서에 원두를 후원하고 있습니다. 함께할 다음 부대를 항상 찾고 있습니다."
  ],
  "sort": 40
 },
 {
  "slug": "goodwill",
  "cupNotes": "Macadamia, almond, vanilla, berry, dark chocolate",
  "nameEn": "Roll Out",
  "nameKo": "롤 아웃",
  "badge": "premium",
  "roastLevel": "dark",
  "line": "core",
  "color": "#8C6A26",
  "compareAtPrices": {
   "200": 13.99,
   "400": 21.99,
   "1000": 38.99
  },
  "prices": {
   "200": 12.59,
   "400": 19.79,
   "1000": 35.09
  },
  "images": {
   "card1": "images/products/goodwill/card1.webp",
   "card2": "images/products/goodwill/card2.webp",
   "bags": {
    "200": "images/products/goodwill/bag-200.webp",
    "400": "images/products/goodwill/bag-400.webp",
    "1000": "images/products/goodwill/bag-1000.webp"
   }
  },
  "image": "images/products/goodwill/bag-400.webp",
  "originEn": "Guatemala Waikan 40% · Nicaragua Segovia 30% · Costa Rica Don Mayo 30%",
  "originKo": "과테말라 와이칸 40% · 니카라과 세고비아 30% · 코스타리카 돈마요 30%",
  "descEn": [
   "When it's time to move, you move. Roll Out brings a rich, buttery macadamia up front, backed by a soft vanilla warmth and a dark chocolate finish that doesn't quit. This is the coffee you drink standing up, cup in one hand, gear in the other. No hesitation. No second-guessing. Just roll.",
   "We donate beans to local firehouses. Always looking for the next unit to team up with."
  ],
  "descKo": [
   "움직여야 할 때는, 움직입니다. 롤 아웃은 진하고 버터리한 마카다미아로 시작해 부드러운 바닐라의 온기, 그리고 끝까지 이어지는 다크초콜릿 피니시로 마무리됩니다. 한 손엔 커피, 한 손엔 장비를 들고 서서 마시는 커피. 망설임 없이, 재고 없이 — 그냥 roll.",
   "지역 소방서에 원두를 후원하고 있습니다. 함께할 다음 부대를 항상 찾고 있습니다."
  ],
  "sort": 50
 },
 {
  "slug": "halloween",
  "cupNotes": "Cinnamon, pumpkin, sugar, spice, cedar",
  "nameEn": "Halloween Shock and Fear",
  "nameKo": "할로윈 충격과 공포",
  "badge": "special",
  "roastLevel": "light",
  "line": "seasonal",
  "soldOut": true,
  "color": "#B9581E",
  "compareAtPrices": {
   "200": 19.99,
   "400": 29.99
  },
  "prices": {
   "200": 17.99,
   "400": 26.99
  },
  "images": {
   "card1": "images/products/halloween/card1.webp",
   "card2": "images/products/halloween/card2.webp",
   "bags": {
    "200": "images/products/halloween/card1.webp",
    "400": "images/products/halloween/card1.webp"
   }
  },
  "image": "images/products/halloween/card1.webp",
  "originEn": "Costa Rica Don Mayo El Milagro Cinnamon Anaerobic Honey 70% · Indonesia Sumatra Mandheling Wet-Hulled 30%",
  "originKo": "코스타리카 돈 마요 엘 밀라그로 시나몬 아나에로빅 허니 70% · 인도네시아 수마트라 만델링 웻헐링 30%",
  "descEn": [
   "This pumpkin spice season doesn't need another run-of-the-mill new release. GADELO's Halloween Shock & Fear takes a light roast base and loads it with real pumpkin spice flavor, cinnamon, and sugar so fall shows up in a single sip."
  ],
  "descKo": [
   "이번 가을, 펌킨 스파이스의 계절에 또 그런 흔한 신상은 필요 없습니다. 가델로의 할로윈 충격과 공포는 라이트 로스팅 베이스에 펌킨 스파이스 풍미와 따뜻한 시나몬, 설탕을 담아, 한 모금에 가을이 느껴지도록 만들었습니다."
  ],
  "sort": 60
 },
 {
  "slug": "alwaysprepared",
  "cupNotes": "Chocolate, macadamia, pistachio, heavy body",
  "nameEn": "Always Prepared",
  "nameKo": "올웨이즈 프리페어드",
  "badge": "special",
  "roastLevel": "dark",
  "line": "core",
  "color": "#0D1F3F",
  "compareAtPrices": {
   "200": 18.99,
   "400": 26.99
  },
  "prices": {
   "200": 17.09,
   "400": 24.29
  },
  "images": {
   "card1": "images/products/alwaysprepared/card1.webp?v=20261012",
   "bags": {
    "200": "images/products/alwaysprepared/card1.webp?v=20261012",
    "400": "images/products/alwaysprepared/card1.webp?v=20261012"
   }
  },
  "image": "images/products/alwaysprepared/card1.webp?v=20261012",
  "originEn": "Guatemala Kin (Washed) 60% · Nicaragua Segovia (Washed) 40%",
  "originKo": "과테말라 킨 워시드 60% · 니카라과 세고비아 워시드 40%",
  "descEn": [
   "Chocolate runs through every sip from first to last, with macadamia and pistachio stepping forward, one note at a time. Well-balanced sweetness and a heavy, nutty body fill the palate.",
   "We donate beans to local firehouses. Always looking for the next unit to team up with."
  ],
  "descKo": [
   "첫 모금부터 끝까지 초콜릿이 중심을 잡아주고, 그 위로 마카다미아와 피스타치오의 고소함이 한 발 한 발 또렷하게 번집니다. 단맛과 밸런스가 좋고, 묵직한 견과류의 풍미가 입안을 가득 채우는 바디감 좋은 블렌드입니다.",
   "지역 소방서에 원두를 후원하고 있습니다. 함께할 다음 부대를 항상 찾고 있습니다."
  ],
  "sort": 70
 },
 {
  "slug": "frozenchosin",
  "cupNotes": "Baked sweet potato, dalgona, toffee, maple syrup",
  "nameEn": "Frozen Chosin",
  "nameKo": "프로즌 초신",
  "badge": "special",
  "roastLevel": "dark",
  "line": "seasonal",
  "color": "#16263B",
  "compareAtPrices": {
   "200": 16.99,
   "400": 24.99
  },
  "prices": {
   "200": 15.29,
   "400": 22.49
  },
  "images": {
   "card1": "images/products/frozenchosin/card1.webp",
   "bags": {
    "200": "images/products/frozenchosin/card1.webp",
    "400": "images/products/frozenchosin/card1.webp"
   }
  },
  "image": "images/products/frozenchosin/card1.webp",
  "originEn": "Indonesia Aceh Gayo (Wet-Hulled) 50% · India Mysore Nuggets (Bold) 35% · Costa Rica Don Mayo (Honey) 15%",
  "originKo": "인도네시아 아체가요 웨트헐드 50% · 인도 마이소르 너겟 볼드 35% · 코스타리카 돈 마요 허니 15%",
  "descEn": [
   "A small star in the snow. A warm cup for the long road.",
   "In December 1950, in the bitter cold of the Chosin Reservoir, U.S. Marines, soldiers of the U.S. Army, British Royal Marines and Korean allies fought their way out against overwhelming odds. At Koto-ri, a faint star appeared one snowbound night, and the Marines began to sing their hymn. Some called it a sign, some called it chance. To those who were there, it was a light in the dark.",
   "Their long walk out helped make possible the evacuation at Hungnam, where tens of thousands of soldiers and Korean civilians boarded ships and sailed to safety.",
   "This blend is our way of saying thank you. Roasted slow and sweet, with notes of baked sweet potato and burnt-sugar toffee, it is made to be held with both hands on a cold morning, and to remind us who walked through the cold so that we could sit down to a warm cup."
  ],
  "descKo": [],
  "sort": 80
 },
 {
  "slug": "christmasapplepie",
  "cupNotes": "Baked apple, cinnamon, sugar",
  "nameEn": "Christmas Apple Pie",
  "nameKo": "크리스마스 애플파이",
  "badge": "special",
  "roastLevel": "light",
  "line": "seasonal",
  "color": "#A8672E",
  "compareAtPrices": {
   "200": 19.99,
   "400": 29.99
  },
  "prices": {
   "200": 17.99,
   "400": 26.99
  },
  "images": {
   "card1": "images/products/christmasapplepie/card1.webp",
   "bags": {
    "200": "images/products/christmasapplepie/card1.webp",
    "400": "images/products/christmasapplepie/card1.webp"
   }
  },
  "image": "images/products/christmasapplepie/card1.webp",
  "originEn": "Costa Rica Don Mayo El Milagro Cinnamon Anaerobic 70% · Colombia Huila Las Palmas Apple Breeze Washed 30%",
  "originKo": "코스타리카 돈마요 엘 밀라그로 시나몬 무산소 70% · 콜롬비아 우일라 라스 팔마스 애플 브리즈 워시드 30%",
  "descEn": [
   "Snow falls outside the window on a December evening, carols drifting down the street while a bakery window glows with a fresh apple pie. Ever since we first tasted one, apple pie is just what Christmas smells like — so this year, we put that apple pie in a cup.",
   "Wrap both hands around the warm mug and baked apple rises first. The first sip is sweet-tart apple, cinnamon settling in slowly behind it like a dusting of sugar. Costa Rica and Colombia beans, roasted medium-light.",
   "With milk, it turns into a cinnamon-apple latte — sweeter, cozier, made for waiting out December one cup at a time. This Christmas, the warmest dessert might just be a cup of coffee.",
   "We donate beans to local firehouses. Always looking for the next unit to team up with."
  ],
  "descKo": [
   "창밖에 눈이 내리는 12월의 저녁. 거리에는 캐럴이 흐르고, 빵집 진열장에는 반짝이는 애플파이가 놓입니다. 애플파이를 알고나서부터 크리스마스에는 애플파이가 생각납니다. 그래서 올해는 그 애플파이를 한 잔의 커피로 만들었습니다.",
   "따뜻한 잔을 두 손으로 감싸면 구운 사과의 향이 먼저 올라옵니다. 한 모금 머금으면 사과의 달콤하고 새콤한 맛이 입안을 채우고, 그 뒤로 시나몬 향이 천천히 번지며 설탕 같은 단맛이 조용히 내려앉습니다. 코스타리카와 콜롬비아 원두를 미디움 라이트로 로스팅했습니다.",
   "우유를 만나면 시나몬 애플 라떼처럼 더 달콤하고 포근해집니다. 크리스마스를 기다리는 동안, 매일 아침 한 잔씩. 올해 크리스마스, 가장 따뜻한 디저트는 한 잔의 커피입니다.",
   "지역 소방서에 원두를 후원하고 있습니다. 함께할 다음 부대를 항상 찾고 있습니다."
  ],
  "sort": 90
 }
];

const MAX_IMAGE_BYTES = 1500000;
let productTablesReady = false;

async function ensureProductTables(env) {
  if (productTablesReady) return;
  await env.DB.batch([
    env.DB.prepare(
      'CREATE TABLE IF NOT EXISTS products (' +
      'slug TEXT PRIMARY KEY, data TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0, ' +
      'active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)'
    ),
    env.DB.prepare(
      'CREATE TABLE IF NOT EXISTS product_images (' +
      'id TEXT PRIMARY KEY, mime TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL)'
    )
  ]);
  await seedBuiltIns(env);
  productTablesReady = true;
}

async function seedBuiltIns(env) {
  const have = await env.DB.prepare('SELECT slug FROM products').all();
  const existing = {};
  (have.results || []).forEach(function (r) { existing[r.slug] = true; });
  const missing = BUILTIN_SEED.filter(function (p) { return !existing[p.slug]; });
  if (!missing.length) return;
  const now = new Date().toISOString();
  await env.DB.batch(missing.map(function (p) {
    const data = validateProduct(p);
    return env.DB.prepare(
      'INSERT OR IGNORE INTO products (slug, data, sort, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)'
    ).bind(p.slug, JSON.stringify(data), p.sort, now, now);
  }));
}

function productRowToObject(row) {
  let data = {};
  try { data = JSON.parse(row.data || '{}'); } catch (e) { data = {}; }
  data.slug = row.slug;
  data.active = !!row.active;
  data.sort = row.sort || 0;
  data.updatedAt = row.updated_at;
  return data;
}

async function listDbProducts(env, includeInactive) {
  if (!env.DB) return [];
  await ensureProductTables(env);
  const q = includeInactive
    ? 'SELECT * FROM products ORDER BY sort ASC, created_at ASC'
    : 'SELECT * FROM products WHERE active = 1 ORDER BY sort ASC, created_at ASC';
  const result = await env.DB.prepare(q).all();
  return (result.results || []).map(productRowToObject);
}

// { slug: { name, prices, soldOut, hidden } } — the same shape as PRODUCTS
// above. Hidden (active = 0) rows are included on purpose: a built-in blend
// that was moved into the DB and then hidden in admin must stop selling,
// not fall back to its old hard-coded PRODUCTS entry.
async function loadDbPriceTable(env) {
  const list = await listDbProducts(env, true);
  const table = {};
  list.forEach(function (p) {
    table[p.slug] = { name: p.nameEn, prices: p.prices || {}, soldOut: !!p.soldOut, hidden: !p.active };
  });
  return table;
}

// Angle brackets are dropped so admin-typed text can never turn into HTML
// on pages that render product names with innerHTML (e.g. the cart drawer).
function cleanText(v, max) {
  return String(v == null ? '' : v).replace(/\r\n/g, '\n').replace(/[<>]/g, '').trim().slice(0, max || 200);
}
function cleanParagraphs(v) {
  const arr = Array.isArray(v) ? v : String(v || '').split(/\n\s*\n/);
  return arr.map(function (p) { return cleanText(p, 3000); }).filter(Boolean).slice(0, 12);
}
function cleanPriceMap(v) {
  const out = {};
  PRODUCT_SIZES.forEach(function (size) {
    const n = Math.round(Number(v && v[size]) * 100) / 100;
    if (isFinite(n) && n > 0 && n < 1000) out[size] = n;
  });
  return out;
}
function cleanUrl(v) {
  const u = cleanText(v, 300);
  if (!u) return '';
  if (!/^https:\/\/[^\s"']+$/.test(u) && !/^images\/[^\s"']+$/.test(u)) throw new Error('Bad image URL');
  return u;
}
function slugify(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 40);
}

function validateProduct(input) {
  const nameEn = cleanText(input.nameEn, 80);
  if (!nameEn) throw new Error('English name is required');
  const prices = cleanPriceMap(input.prices);
  if (!Object.keys(prices).length) throw new Error('At least one size needs a price');
  const compareAtPrices = cleanPriceMap(input.compareAtPrices);
  Object.keys(compareAtPrices).forEach(function (k) {
    if (!prices[k] || compareAtPrices[k] <= prices[k]) delete compareAtPrices[k];
  });
  const roast = ['light', 'medium', 'dark'].indexOf(input.roastLevel) !== -1 ? input.roastLevel : 'medium';
  const color = /^#[0-9a-fA-F]{6}$/.test(input.color || '') ? input.color : '#4B3A2A';
  // Image URLs: either an uploaded /img/<id> URL (https://...) or one of
  // the site's own files (images/...), as the blends moved over from
  // js/products.js use. card1 = bean-card art (homepage grid), bags = the
  // per-size photo on the product page, image = cart/fallback photo.
  const image = cleanUrl(input.image);
  const inImages = input.images || {};
  const card1 = cleanUrl(inImages.card1) || image;
  const card2 = cleanUrl(inImages.card2);
  const bags = {};
  Object.keys(prices).forEach(function (k) {
    const b = cleanUrl(inImages.bags && inImages.bags[k]) || card1;
    if (b) bags[k] = b;
  });
  const images = {};
  if (card1) images.card1 = card1;
  if (card2) images.card2 = card2;
  if (Object.keys(bags).length) images.bags = bags;
  return {
    nameEn: nameEn,
    nameKo: cleanText(input.nameKo, 80),
    badge: ['special', 'house', 'premium', 'flagship'].indexOf(input.badge) !== -1 ? input.badge : 'special',
    roastLevel: roast,
    line: input.line === 'core' ? 'core' : 'seasonal',
    color: color,
    cupNotes: cleanText(input.cupNotes, 200),
    compareAtPrices: compareAtPrices,
    prices: prices,
    images: images,
    image: image || card1,
    originEn: cleanText(input.originEn, 300),
    originKo: cleanText(input.originKo, 300),
    descEn: cleanParagraphs(input.descEn),
    descKo: cleanParagraphs(input.descKo),
    soldOut: !!input.soldOut
  };
}

async function handlePublicProducts(request, env) {
  let products = [];
  let hidden = [];
  try {
    const all = await listDbProducts(env, true);
    products = all.filter(function (p) { return p.active; });
    // Built-in blends hidden in admin — the site removes their hard-coded
    // card/entry too.
    hidden = all.filter(function (p) { return !p.active; }).map(function (p) { return p.slug; });
  } catch (err) {
    console.error('[GADELO] listDbProducts failed', err);
  }
  const headers = Object.assign({}, corsHeaders(env), {
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'public, max-age=60'
  });
  return new Response(JSON.stringify({ products: products, hidden: hidden }), { status: 200, headers: headers });
}

async function handleAdminProducts(request, env) {
  if (!(await requireAdmin(request, env))) return jsonResponse({ error: 'unauthorized' }, 401, env);
  if (!env.DB) return jsonResponse({ error: 'database_not_configured' }, 500, env);
  const products = await listDbProducts(env, true);
  return jsonResponse({ products: products, builtIn: Object.keys(PRODUCTS) }, 200, env);
}

async function handleAdminSaveProduct(request, env) {
  if (!(await requireAdmin(request, env))) return jsonResponse({ error: 'unauthorized' }, 401, env);
  if (!env.DB) return jsonResponse({ error: 'database_not_configured' }, 500, env);
  await ensureProductTables(env);
  const body = await request.json();
  const input = body.product || {};
  let data;
  try {
    data = validateProduct(input);
  } catch (err) {
    return jsonResponse({ error: 'invalid', message: err.message }, 400, env);
  }
  // body.mode === 'import' copies a built-in blend (js/products.js /
  // PRODUCTS above) into the DB under its existing slug, so it can be edited
  // in admin from then on. admin-products.js does this automatically the
  // first time the Products tab opens.
  const isImport = body.mode === 'import';
  const isNew = isImport || !input.slug;
  const slug = isImport ? String(input.slug || '')
    : isNew ? slugify(input.newSlug || data.nameEn) : String(input.slug);
  if (!/^[a-z0-9]{2,40}$/.test(slug)) {
    return jsonResponse({ error: 'invalid', message: 'English name must contain letters or numbers' }, 400, env);
  }
  if (isImport && !PRODUCTS[slug]) {
    return jsonResponse({ error: 'invalid', message: 'Not a built-in blend' }, 400, env);
  }
  if (isNew && !isImport && PRODUCTS[slug]) {
    return jsonResponse({ error: 'invalid', message: 'A product with this English name already exists' }, 400, env);
  }
  const existing = await env.DB.prepare('SELECT slug FROM products WHERE slug = ?').bind(slug).first();
  if (isNew && existing) {
    if (isImport) return jsonResponse({ ok: true, skipped: true }, 200, env);
    return jsonResponse({ error: 'invalid', message: 'A product with this English name already exists' }, 400, env);
  }
  if (!isNew && !existing) return jsonResponse({ error: 'not_found' }, 404, env);
  const now = new Date().toISOString();
  const active = input.active === false ? 0 : 1;
  let sort = parseInt(input.sort, 10);
  if (isNaN(sort)) {
    // New products go to the end of the homepage grid.
    const maxRow = await env.DB.prepare('SELECT MAX(sort) AS m FROM products').first();
    sort = ((maxRow && maxRow.m) || 0) + 10;
  }
  if (isNew) {
    await env.DB.prepare(
      'INSERT INTO products (slug, data, sort, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(slug, JSON.stringify(data), sort, active, now, now).run();
  } else {
    await env.DB.prepare(
      'UPDATE products SET data = ?, sort = ?, active = ?, updated_at = ? WHERE slug = ?'
    ).bind(JSON.stringify(data), sort, active, now, slug).run();
  }
  const row = await env.DB.prepare('SELECT * FROM products WHERE slug = ?').bind(slug).first();
  return jsonResponse({ product: productRowToObject(row) }, 200, env);
}

async function handleAdminUploadImage(request, env) {
  if (!(await requireAdmin(request, env))) return jsonResponse({ error: 'unauthorized' }, 401, env);
  if (!env.DB) return jsonResponse({ error: 'database_not_configured' }, 500, env);
  await ensureProductTables(env);
  const mime = (request.headers.get('Content-Type') || '').split(';')[0].trim();
  if (['image/webp', 'image/jpeg', 'image/png'].indexOf(mime) === -1) {
    return jsonResponse({ error: 'invalid', message: 'Use a JPG, PNG or WebP image' }, 400, env);
  }
  const buf = await request.arrayBuffer();
  if (!buf.byteLength || buf.byteLength > MAX_IMAGE_BYTES) {
    return jsonResponse({ error: 'invalid', message: 'Image is too large' }, 400, env);
  }
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  const id = crypto.randomUUID().replace(/-/g, '');
  await env.DB.prepare('INSERT INTO product_images (id, mime, data, created_at) VALUES (?, ?, ?, ?)')
    .bind(id, mime, btoa(bin), new Date().toISOString())
    .run();
  const url = new URL(request.url);
  return jsonResponse({ url: url.origin + '/img/' + id }, 200, env);
}

async function handleImage(request, env, id) {
  if (!env.DB || !/^[a-f0-9]{32}$/.test(id)) return new Response('Not found', { status: 404 });
  await ensureProductTables(env);
  const row = await env.DB.prepare('SELECT mime, data FROM product_images WHERE id = ?').bind(id).first();
  if (!row) return new Response('Not found', { status: 404 });
  const bin = atob(row.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': row.mime,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Access-Control-Allow-Origin': '*'
    }
  });
}

async function handleCreateOrder(request, env) {
  const body = await request.json();
  let dbProducts = {};
  try {
    dbProducts = await loadDbPriceTable(env);
  } catch (err) {
    console.error('[GADELO] loadDbPriceTable failed', err);
  }
  const purchaseUnit = buildPurchaseUnit(body, dbProducts);
  const accessToken = await getAccessToken(env);

  const res = await fetch(env.PAYPAL_API_BASE + '/v2/checkout/orders', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + accessToken,
      'Content-Type': 'application/json',
      'PayPal-Request-Id': crypto.randomUUID()
    },
    body: JSON.stringify({ intent: 'CAPTURE', purchase_units: [purchaseUnit] })
  });
  const data = await res.json();
  if (!res.ok) return jsonResponse({ error: 'create_order_failed', details: data }, 502, env);

  try {
    await insertPendingOrder(env, body, purchaseUnit, data.id);
  } catch (err) {
    // Never fail a real checkout over our own order-history write.
    console.error('[GADELO] insertPendingOrder failed', err);
  }

  return jsonResponse({ id: data.id }, 200, env);
}

async function handleCaptureOrder(request, env) {
  const body = await request.json();
  if (!body.orderId) return jsonResponse({ error: 'orderId is required' }, 400, env);
  const accessToken = await getAccessToken(env);

  const res = await fetch(
    env.PAYPAL_API_BASE + '/v2/checkout/orders/' + encodeURIComponent(body.orderId) + '/capture',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + accessToken,
        'Content-Type': 'application/json',
        'PayPal-Request-Id': crypto.randomUUID()
      }
    }
  );
  const data = await res.json();
  if (!res.ok) return jsonResponse({ error: 'capture_failed', details: data }, 502, env);

  try {
    await markOrderCaptured(env, body.orderId);
  } catch (err) {
    console.error('[GADELO] markOrderCaptured failed', err);
  }

  return jsonResponse(data, 200, env);
}

// ---------------------------------------------------------------------------
// PAGE EDITOR (4단계 — 어드민에서 페이지 디자인 편집) — added 2026-12-20.
// admin-pages.html (드래그 편집기) reads and saves the site's .html files
// through these routes. The Worker commits straight to the GitHub repo that
// GitHub Pages serves, so a save shows up on the live site in ~1 minute and
// every save is one Git commit (→ 되돌리기 = revert that commit on GitHub).
//
// Same admin password/token as the Orders/Products tabs — nothing new to
// log into. Extra Worker variables this needs:
//   GITHUB_TOKEN   Secret — fine-grained token, ONLY this repo,
//                  "Contents: Read and write". Never put it in site code.
//   GITHUB_REPO    (optional) default 'wilsondecasa/GADELO-online-shop'
//   GITHUB_BRANCH  (optional) default 'gadelo' (the branch Pages serves)
//
// Pages that run checkout/login/admin logic are never editable here, even
// by an admin — the editor only rewrites the marked regions of a page
// (<!-- gb:region ... --> … <!-- /gb:region ... -->) or creates brand-new
// pages, and these files have no business being touched by it.
// ---------------------------------------------------------------------------
const PAGE_PROTECTED = ['admin.html', 'admin-pages.html', 'login.html', 'checkout.html', 'product.html'];
const PAGE_MAX_BYTES = 3 * 1024 * 1024;

function pageRepo(env) {
  return {
    repo: env.GITHUB_REPO || 'wilsondecasa/GADELO-online-shop',
    branch: env.GITHUB_BRANCH || 'gadelo'
  };
}
function validPagePath(path) {
  return typeof path === 'string' && /^[a-z0-9][a-z0-9-]{0,60}\.html$/.test(path) && PAGE_PROTECTED.indexOf(path) === -1;
}
async function githubApi(env, path, opts) {
  opts = opts || {};
  const { repo } = pageRepo(env);
  return fetch('https://api.github.com/repos/' + repo + path, {
    method: opts.method || 'GET',
    headers: Object.assign({
      Authorization: 'Bearer ' + env.GITHUB_TOKEN,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'gadelo-admin-pages'
    }, opts.body ? { 'Content-Type': 'application/json' } : {}),
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
}
function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}
function base64ToUtf8(b64) {
  const bin = atob(String(b64 || '').replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
async function pageGuard(request, env) {
  if (!(await requireAdmin(request, env))) return jsonResponse({ error: 'unauthorized' }, 401, env);
  if (!env.GITHUB_TOKEN) {
    return jsonResponse({ error: 'github_not_configured', message: 'Worker에 GITHUB_TOKEN이 아직 없어요' }, 500, env);
  }
  return null;
}

// GET /admin/pages — the site's top-level .html files, marked editable or not.
async function handleAdminPagesList(request, env) {
  const bad = await pageGuard(request, env);
  if (bad) return bad;
  const { branch } = pageRepo(env);
  const res = await githubApi(env, '/contents/?ref=' + encodeURIComponent(branch));
  if (!res.ok) return jsonResponse({ error: 'github_error', message: 'GitHub 목록 읽기 실패 (' + res.status + ')' }, 502, env);
  const items = await res.json();
  const pages = (Array.isArray(items) ? items : [])
    .filter(function (f) { return f.type === 'file' && /\.html$/.test(f.name); })
    .map(function (f) { return { path: f.name, editable: validPagePath(f.name) }; });
  return jsonResponse({ pages: pages }, 200, env);
}

// GET /admin/pages/file?path=index.html — current text + sha (sha is sent
// back on save so two saves can't silently overwrite each other).
async function handleAdminPageGet(request, env) {
  const bad = await pageGuard(request, env);
  if (bad) return bad;
  const path = new URL(request.url).searchParams.get('path');
  if (!validPagePath(path)) return jsonResponse({ error: 'invalid', message: '편집할 수 없는 페이지예요' }, 400, env);
  const { branch } = pageRepo(env);
  const res = await githubApi(env, '/contents/' + path + '?ref=' + encodeURIComponent(branch));
  if (res.status === 404) return jsonResponse({ error: 'not_found', message: '페이지가 없어요' }, 404, env);
  if (!res.ok) return jsonResponse({ error: 'github_error', message: 'GitHub 읽기 실패 (' + res.status + ')' }, 502, env);
  const file = await res.json();
  let content = '';
  if (file.content) {
    content = base64ToUtf8(file.content);
  } else {
    // Files over 1MB come back without inline content — fetch the blob.
    const blobRes = await githubApi(env, '/git/blobs/' + file.sha);
    if (!blobRes.ok) return jsonResponse({ error: 'github_error', message: 'GitHub 읽기 실패 (' + blobRes.status + ')' }, 502, env);
    content = base64ToUtf8((await blobRes.json()).content);
  }
  return jsonResponse({ path: path, sha: file.sha, content: content }, 200, env);
}

// POST /admin/pages/save  { path, content, sha?, message? }
//   sha present  → update that exact version (409 if it changed meanwhile)
//   sha missing  → create a NEW page (409 if the file already exists)
async function handleAdminPageSave(request, env) {
  const bad = await pageGuard(request, env);
  if (bad) return bad;
  const body = await request.json();
  const path = body.path;
  const content = body.content;
  if (!validPagePath(path)) return jsonResponse({ error: 'invalid', message: '편집할 수 없는 페이지예요' }, 400, env);
  if (typeof content !== 'string' || content.indexOf('<html') === -1) {
    return jsonResponse({ error: 'invalid', message: '페이지 내용이 비어 있어요' }, 400, env);
  }
  if (new TextEncoder().encode(content).length > PAGE_MAX_BYTES) {
    return jsonResponse({ error: 'invalid', message: '페이지가 너무 커요 (3MB 이하)' }, 400, env);
  }
  const { branch } = pageRepo(env);
  const payload = {
    message: String(body.message || ('Admin page editor: ' + path)).slice(0, 200),
    content: utf8ToBase64(content),
    branch: branch
  };
  if (body.sha) payload.sha = String(body.sha);
  const res = await githubApi(env, '/contents/' + path, { method: 'PUT', body: payload });
  if (res.status === 409 || res.status === 422) {
    return jsonResponse({
      error: 'conflict',
      message: body.sha
        ? '그 사이에 이 페이지가 바뀌었어요. 다시 불러온 뒤 저장해 주세요.'
        : '같은 이름의 페이지가 이미 있어요.'
    }, 409, env);
  }
  if (!res.ok) return jsonResponse({ error: 'github_error', message: 'GitHub 저장 실패 (' + res.status + ')' }, 502, env);
  const out = await res.json();
  return jsonResponse({
    ok: true,
    sha: out.content && out.content.sha,
    commit: out.commit && out.commit.sha,
    commitUrl: out.commit && out.commit.html_url
  }, 200, env);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders(env) });
    }

    try {
      if (request.method === 'POST' && url.pathname === '/create-order') {
        return await handleCreateOrder(request, env);
      }
      if (request.method === 'POST' && url.pathname === '/capture-order') {
        return await handleCaptureOrder(request, env);
      }
      // 2026-11-02 (1단계) — admin.html's login + order list.
      if (request.method === 'POST' && url.pathname === '/admin/login') {
        return await handleAdminLogin(request, env);
      }
      if (request.method === 'GET' && url.pathname === '/admin/orders') {
        return await handleAdminOrders(request, env);
      }
      // 2026-11-09 (2단계) — customer accounts: login.html + checkout.html's
      // inline account section.
      if (request.method === 'POST' && url.pathname === '/customer/signup') {
        return await handleCustomerSignup(request, env);
      }
      if (request.method === 'POST' && url.pathname === '/customer/login') {
        return await handleCustomerLogin(request, env);
      }
      if (request.method === 'GET' && url.pathname === '/customer/me') {
        return await handleCustomerMe(request, env);
      }
      if (request.method === 'POST' && url.pathname === '/customer/save-address') {
        return await handleCustomerSaveAddress(request, env);
      }
      // 2026-12-08 (3단계) — admin.html "Products" tab + the site's
      // admin-added products (js/products-remote.js).
      if (request.method === 'GET' && url.pathname === '/products') {
        return await handlePublicProducts(request, env);
      }
      if (request.method === 'GET' && url.pathname.indexOf('/img/') === 0) {
        return await handleImage(request, env, url.pathname.slice(5));
      }
      if (request.method === 'GET' && url.pathname === '/admin/products') {
        return await handleAdminProducts(request, env);
      }
      if (request.method === 'POST' && url.pathname === '/admin/products/save') {
        return await handleAdminSaveProduct(request, env);
      }
      if (request.method === 'POST' && url.pathname === '/admin/images') {
        return await handleAdminUploadImage(request, env);
      }
      // 2026-12-20 (4단계) — admin-pages.html page editor.
      if (request.method === 'GET' && url.pathname === '/admin/pages') {
        return await handleAdminPagesList(request, env);
      }
      if (request.method === 'GET' && url.pathname === '/admin/pages/file') {
        return await handleAdminPageGet(request, env);
      }
      if (request.method === 'POST' && url.pathname === '/admin/pages/save') {
        return await handleAdminPageSave(request, env);
      }
      if (request.method === 'GET' && url.pathname === '/health') {
        return jsonResponse({ ok: true }, 200, env);
      }
    } catch (err) {
      return jsonResponse({ error: 'server_error', message: err.message }, 500, env);
    }

    return jsonResponse({ error: 'not_found' }, 404, env);
  }
};
