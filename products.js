/**
 * PRODUCT CATALOG (from the Supabase database)
 * ---------------------------------------------
 * Products + categories come from Supabase (add/edit them on the private admin page).
 * Price is computed here:  price = (gms x price per gram) + (gms x 500 EGP making charge)
 * Works for gold (18/21/24k) and silver (800/925/999). Silver gram price is automatic, like gold.
 * Prices: international spot (gold-api.com) x USD->EGP (open.er-api.com), refreshed every 5 minutes; data/gold.json is only the fallback.
 * Local-market adjustment is a separate, optional setting (see js/config.js and price-check.html).
 *
 * Photos: each product has a list of photos (Google Drive links, "Anyone with the link").
 *   - Cards load ONLY the first photo, small (~480px).
 *   - The other photos load only when a visitor opens the gallery, one at a time (+ tiny thumbnails).
 *
 * Exposes: window.PRODUCTS, window.CATEGORIES, window.CATALOG.ready, "catalogready" event.
 */
(function () {
  window.PRODUCTS = [];
  window.CATEGORIES = [];
  const FALLBACK = "assets/img/logo.png";

  function driveId(link) {
    const m = link.match(/\/d\/([\w-]{10,})/) || link.match(/[?&]id=([\w-]{10,})/);
    return m && /drive\.google\.com|docs\.google\.com/.test(link) ? m[1] : null;
  }
  function photo(entry) {
    const id = driveId(entry);
    const drive = (w) => "https://drive.google.com/thumbnail?id=" + id + "&sz=w" + w;
    if (id) return { thumb: drive(120), small: drive(480), full: drive(1200) };
    const url = /^https?:\/\//i.test(entry) ? entry : "products/" + entry;
    return { thumb: url, small: url, full: url };
  }
  function photosOf(row) {
    let list = Array.isArray(row.images) ? row.images : [];
    list = list.map((x) => String(x || "").trim()).filter(Boolean);
    if (!list.length && row.image_url) list = [row.image_url.trim()];
    return list.length ? list.map(photo) : [{ thumb: FALLBACK, small: FALLBACK, full: FALLBACK }];
  }
  function imgFallback(img) { img.onerror = null; img.src = FALLBACK; }

  function api(path) {
    const c = window.SITE_CONFIG || {};
    const headers = { apikey: c.supabaseAnonKey };
    if (/^eyJ/.test(c.supabaseAnonKey)) headers.Authorization = "Bearer " + c.supabaseAnonKey; // legacy JWT keys only
    return fetch(c.supabaseUrl + "/rest/v1/" + path, { headers }).then((r) => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  /* =====================================================================================
     METAL PRICES PER GRAM (EGP)      -> { gold:{24,21,18}, silver:{999,925,800}, meta:{...} }

     Three layers that are kept SEPARATE on purpose:
       1) INTERNATIONAL (raw)   XAU/XAG spot (gold-api.com, USD per troy ounce) x USD->EGP (open.er-api.com)
       2) LOCAL-MARKET ADJUSTMENT (optional, config)   goldPriceAdjustPercent / goldPremiumEgp / silverPriceAdjustPercent
                                 = the Egyptian market's difference vs. international. Default 0. Set it from a VERIFIED
                                   reference (see price-check.html), never by guessing.
       3) WORKMANSHIP (مصنعية)  added later, per product, in priceOf(). Never mixed into the gram price.
     Dealer buy / sell prices are not modelled here: the gram price is "what a customer pays per gram" only.

     Data trust order:  LIVE  ->  data/gold.json snapshot (<= 3 h old)  ->  last good prices in memory
     A manual override (goldPriceOverride / silverPriceOverride) always wins.
     Every number is kept un-rounded; rounding happens once, at the final product price.
     Diagnostics for support: open the browser console and type   PRICE_DIAG
     ===================================================================================== */
  const GOLD_K = [24, 21, 18], SILVER_K = [999, 925, 800];
  const OZ = 31.1034768;                      // grams per troy ounce
  const REFRESH_MS = 5 * 60 * 1000, MIN = 60e3, HOUR = 3600e3;
  const LIMITS = { xau: [200, 50000], xag: [2, 2000], egp: [5, 1000] };      // sanity ranges
  const METAL_AGE = { aging: 15 * MIN, stale: 60 * MIN, reject: 72 * HOUR };   // age of the price tick itself
  const FX_AGE = { aging: 30 * HOUR, stale: 72 * HOUR, reject: 14 * 24 * HOUR }; // ExchangeRate-API open access = once a day
  const MAX_JUMP = 0.08;                      // ignore a >8% move vs. the last accepted tick (data glitch guard)
  const FX_KEY = "gh_usd_egp_v1";

  let lastGood = null, tick = null, fxState = null, fxRetryAt = 0;
  const diag = (window.PRICE_DIAG = { errors: [] });
  const note = (m) => { diag.errors.unshift(new Date().toISOString() + "  " + m); diag.errors.length = Math.min(diag.errors.length, 10); };
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  const inRange = (v, r) => Number.isFinite(v) && v >= r[0] && v <= r[1];
  const statusOf = (age, lim) => (age < lim.aging ? "fresh" : age < lim.stale ? "aging" : "stale");
  const worst = (a, b) => { const o = ["fresh", "aging", "unverified", "stale"]; return o[Math.max(o.indexOf(a), o.indexOf(b))]; };

  async function getJSON(url, ms) {
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), ms || 8000) : null;
    try {
      const r = await fetch(url, ctl ? { signal: ctl.signal, cache: "no-store" } : { cache: "no-store" });
      if (!r.ok) throw new Error(url + " -> HTTP " + r.status);
      return await r.json();
    } finally { if (t) clearTimeout(t); }
  }

  /* pure maths (also used by the tests): raw international gram prices, un-rounded.
     24k = XAU/oz / 31.1034768 x USD->EGP ; 21k = 24k x 21/24 ; 18k = 24k x 18/24
     silver: XAG is pure silver, so purity ratio = fineness/1000 (999 -> 0.999, 925 -> 0.925, 800 -> 0.8) */
  function computeRaw(xau, xag, usdEgp) {
    const g24 = (xau / OZ) * usdEgp, s100 = (xag / OZ) * usdEgp;
    const gold = {}, silver = {};
    GOLD_K.forEach((k) => (gold[k] = g24 * (k / 24)));
    SILVER_K.forEach((k) => (silver[k] = s100 * (k / 1000)));
    return { gold, silver };
  }

  /* local-market adjustment (layer 2). Applied once, to the raw numbers, never to a local feed or an override. */
  function applyAdjust(raw, c) {
    const pctG = Number(c.goldPriceAdjustPercent) || 0, pctS = Number(c.silverPriceAdjustPercent) || 0, prem = Number(c.goldPremiumEgp) || 0;
    const gold = {}, silver = {};
    GOLD_K.forEach((k) => (gold[k] = raw.gold[k] * (1 + pctG / 100) + prem * (k / 24)));
    SILVER_K.forEach((k) => (silver[k] = raw.silver[k] * (1 + pctS / 100)));
    return { gold, silver, adj: { goldPercent: pctG, goldPremiumEgp24: prem, silverPercent: pctS } };
  }

  /* ---- USD->EGP: fetched at most once per provider update, cached in the browser ---- */
  async function getFx() {
    const now = Date.now();
    if (!fxState) fxState = store.get(FX_KEY);
    const due = !fxState || (now >= fxState.next && now >= fxRetryAt);
    let from = "cache";
    if (due) {
      try {
        const j = await getJSON("https://open.er-api.com/v6/latest/USD");
        const rate = Number(j && j.rates && j.rates.EGP), last = Number(j.time_last_update_unix) * 1000, next = Number(j.time_next_update_unix) * 1000;
        if (j.result !== "success" || !inRange(rate, LIMITS.egp)) throw new Error("bad FX payload");
        const unchanged = fxState && fxState.last === last;
        fxState = { rate, last: last || now, next: next || now + 24 * HOUR, fetchedAt: now };
        fxRetryAt = unchanged ? now + 30 * MIN : 0;      // provider has not published yet -> do not hammer it (it rate-limits, HTTP 429)
        store.set(FX_KEY, fxState); from = "fetched";
      } catch (e) {
        fxRetryAt = now + 20 * MIN;                       // matches the provider's 20-minute 429 reset
        note("FX fetch failed: " + e.message);
        if (!fxState) throw e;
      }
    }
    const age = now - fxState.last;
    if (age > FX_AGE.reject) throw new Error("USD/EGP rate is older than 14 days");
    return { rate: fxState.rate, last: fxState.last, next: fxState.next, status: statusOf(age, FX_AGE), from };
  }

  /* ---- XAU / XAG ticks: validated, never allowed to go back in time ---- */
  async function getMetals() {
    const [g, s] = await Promise.all([getJSON("https://api.gold-api.com/price/XAU"), getJSON("https://api.gold-api.com/price/XAG")]);
    const now = Date.now();
    const xau = Number(g.price), xag = Number(s.price), xauAt = Date.parse(g.updatedAt), xagAt = Date.parse(s.updatedAt);
    if (!inRange(xau, LIMITS.xau) || !inRange(xag, LIMITS.xag)) throw new Error("metal price outside sane range");
    for (const t of [xauAt, xagAt]) if (Number.isFinite(t) && now - t > METAL_AGE.reject) throw new Error("metal price tick is older than 72 h");
    if (tick && now - tick.gotAt < 6 * HOUR && (Math.abs(xau / tick.xau - 1) > MAX_JUMP || Math.abs(xag / tick.xag - 1) > MAX_JUMP))
      throw new Error("implausible jump vs. last accepted tick - ignored");
    const nt = { xau, xag, xauAt, xagAt, gotAt: now };
    if (tick) {                                           // a response older than what we already hold must not overwrite it
      if (Number.isFinite(xauAt) && Number.isFinite(tick.xauAt) && xauAt < tick.xauAt) { nt.xau = tick.xau; nt.xauAt = tick.xauAt; }
      if (Number.isFinite(xagAt) && Number.isFinite(tick.xagAt) && xagAt < tick.xagAt) { nt.xag = tick.xag; nt.xagAt = tick.xagAt; }
    }
    tick = nt;
    return nt;
  }

  async function fromMarket() {
    const m = await getMetals();
    const fx = await getFx();
    const now = Date.now();
    const known = Number.isFinite(m.xauAt) && Number.isFinite(m.xagAt);
    const metalAge = known ? Math.max(now - m.xauAt, now - m.xagAt) : null;
    const metalStatus = known ? statusOf(metalAge, METAL_AGE) : "unverified";
    const status = worst(metalStatus, fx.status);
    const raw = computeRaw(m.xau, m.xag, fx.rate);
    const dataTime = known ? Math.min(m.xauAt, m.xagAt) : now;
    return {
      gold: raw.gold, silver: raw.silver,
      inputs: { xauUsd: m.xau, xauUpdatedAt: m.xauAt, xagUsd: m.xag, xagUpdatedAt: m.xagAt, usdEgp: fx.rate, fxUpdatedAt: fx.last, fxNextUpdateAt: fx.next, fxFrom: fx.from },
      meta: { live: status === "fresh" || status === "aging", status, updated: new Date(dataTime).toISOString(), fxUpdated: new Date(fx.last).toISOString(), source: "gold-api.com x open.er-api.com" }
    };
  }

  async function fromSnapshot() {
    const j = await getJSON("data/gold.json?v=" + Math.floor(Date.now() / REFRESH_MS));
    const at = Date.parse(j.goldUpdatedAt || j.updated);
    if (!Number.isFinite(at) || Date.now() - at > 3 * HOUR) throw new Error("snapshot too old - ignored");
    let raw;
    if (inRange(Number(j.xauUsd), LIMITS.xau) && inRange(Number(j.xagUsd), LIMITS.xag) && inRange(Number(j.usdEgp), LIMITS.egp)) raw = computeRaw(Number(j.xauUsd), Number(j.xagUsd), Number(j.usdEgp));
    else { raw = { gold: Object.assign({}, j.prices), silver: Object.assign({}, j.silver) }; }
    if (!(raw.gold[21] > 0)) throw new Error("empty snapshot");
    return { gold: raw.gold, silver: raw.silver, inputs: { xauUsd: j.xauUsd, xagUsd: j.xagUsd, usdEgp: j.usdEgp }, meta: { live: false, status: "snapshot", updated: new Date(at).toISOString(), fxUpdated: j.fxUpdatedAt || null, source: "data/gold.json" } };
  }

  /* OPTIONAL: your own local-market price feed (a URL a data partner gives you with permission).
     Set  localPriceUrl  in js/config.js. JSON:  { "updated": ISO time, "prices": {"24":..,"21":..,"18":..}, "silver": {"999":..,"925":..,"800":..} }
     It is already a local price, so layer 2 is not applied to it. */
  async function fromLocalFeed(url) {
    const j = await getJSON(url);
    const at = Date.parse(j.updated);
    const gold = Object.assign({}, j.prices), silver = Object.assign({}, j.silver);
    if (!(gold[21] > 0) || !Number.isFinite(at) || Date.now() - at > 3 * HOUR) throw new Error("bad or stale local feed");
    return { gold, silver, inputs: {}, meta: { live: true, status: "fresh", updated: new Date(at).toISOString(), source: "local feed" } };
  }

  async function getPrices() {
    const c = window.SITE_CONFIG || {};
    let p = null, local = false;
    if (c.localPriceUrl) { try { p = await fromLocalFeed(c.localPriceUrl); local = true; } catch (e) { note("local feed: " + e.message); } }
    if (!p) { try { p = await fromMarket(); } catch (e) { note("live: " + e.message); console.warn("Live gold price failed:", e.message); } }
    if (!p) { try { p = await fromSnapshot(); } catch (e) { note("snapshot: " + e.message); console.warn("gold.json not usable:", e.message); } }
    if (p) { lastGood = p; diag.lastRefresh = new Date().toISOString(); }
    else if (lastGood) p = Object.assign({}, lastGood, { meta: Object.assign({}, lastGood.meta, { live: false, status: "stale" }) });   // keep the last valid data, flagged
    else p = { gold: {}, silver: {}, inputs: {}, meta: { live: false, status: "none", updated: null, source: "none" } };

    const raw = { gold: Object.assign({}, p.gold), silver: Object.assign({}, p.silver) };
    const fin = local ? { gold: Object.assign({}, p.gold), silver: Object.assign({}, p.silver), adj: { goldPercent: 0, goldPremiumEgp24: 0, silverPercent: 0 } } : applyAdjust(raw, c);
    const og = c.goldPriceOverride || {}, os = c.silverPriceOverride || {};
    GOLD_K.forEach((k) => { if (og[k] > 0) fin.gold[k] = og[k]; });
    SILVER_K.forEach((k) => { if (os[k] > 0) fin.silver[k] = os[k]; });

    Object.assign(diag, p.inputs || {}, {
      source: p.meta.source, status: p.meta.status, dataTime: p.meta.updated,
      raw: { 24: raw.gold[24], 21: raw.gold[21], 18: raw.gold[18], silver999: raw.silver[999] },
      final: { 24: fin.gold[24], 21: fin.gold[21], 18: fin.gold[18], silver999: fin.silver[999] },
      adjustments: fin.adj, overrides: { gold: og, silver: os }
    });
    return { gold: fin.gold, silver: fin.silver, raw, meta: p.meta };
  }
  const getGold = async () => (await getPrices()).gold;   // kept for older callers

  /* Diagnostic: compare our RAW (international) 21k with a verified Egyptian 21k reference (the price a customer pays).
     implied USD/EGP = (ref21 x 31.1034768) / (XAU x 21/24). It is only an implied number: a local premium would produce the same gap. */
  function diagnose(ref21, opt) {
    const o = opt || {};
    const xau = Number(o.xauUsd || diag.xauUsd), fx = Number(o.usdEgp || diag.usdEgp);
    if (!(xau > 0) || !(fx > 0) || !(ref21 > 0)) return null;
    const raw21 = computeRaw(xau, 1, fx).gold[21];
    const diff = ref21 - raw21;
    const implied = (ref21 * OZ) / (xau * 21 / 24);
    return {
      xauUsd: xau, usdEgpUsed: fx, raw21, ref21, diffEgp: diff, diffPct: (diff / raw21) * 100,
      impliedUsdEgp: implied, impliedVsUsedPct: (implied / fx - 1) * 100,
      suggestedGoldPriceAdjustPercent: (diff / raw21) * 100,
      suggestedGoldPremiumEgp24: diff * (24 / 21)
    };
  }

  /* the one place the price formula lives: (grams x gram price) + (grams x making charge) */
  function priceOf(metal, purity, gms, prices) {
    const c = window.SITE_CONFIG || {};
    const perGram = ((metal === "silver" ? prices.silver : prices.gold) || {})[purity];
    const make = Number((c.workmanshipPerGram || {})[metal === "silver" ? "silver" : "gold"]);
    const rate = make >= 0 ? make : 500;
    return perGram > 0 && gms > 0 ? Math.round(gms * perGram + gms * rate) : null;
  }

  let RAW_ROWS = [];
  function build(rows, prices) {
    return rows
      .map((r) => {
        const metal = r.metal === "silver" ? "silver" : "gold";
        const karat = Number(r.karat), gms = Number(r.gms);
        const photos = photosOf(r);
        return {
          id: r.id, category: r.category, metal, karat, gms, photos, image: photos[0].small, localDefault: false,
          price: priceOf(metal, karat, gms, prices),
          name: { ar: r.name_ar, en: r.name_en || r.name_ar },
          desc: { ar: r.desc_ar || "", en: r.desc_en || r.desc_ar || "" }
        };
      })
      .filter((p) => p.price != null);
  }

  async function load() {
    const c = window.SITE_CONFIG || {};
    if (!c.supabaseUrl || /PASTE_/.test(c.supabaseUrl)) { console.warn("Supabase is not configured (js/config.js)."); return; }
    try {
      const [cats, rows, prices] = await Promise.all([
        api("categories?select=slug,name_ar,name_en&order=sort_order"),
        api("products_priced?select=*&order=created_at.desc"),
        getPrices()
      ]);
      window.CATEGORIES = cats.map((k) => ({ slug: k.slug, name: { ar: k.name_ar, en: k.name_en || k.name_ar } }));
      RAW_ROWS = rows;
      window.PRICES = prices;
      window.PRODUCTS = build(rows, prices);
    } catch (e) { console.error("Could not load catalog:", e); }
  }

  /* re-price every product from fresh market data, every 5 minutes (and when the tab becomes visible again) */
  let refreshing = false, lastRefresh = Date.now();
  async function refreshPrices() {
    if (refreshing || !RAW_ROWS.length) return;
    refreshing = true;
    try {
      const prices = await getPrices();
      if (prices.meta && prices.meta.updated) {
        window.PRICES = prices;
        window.PRODUCTS = build(RAW_ROWS, prices);
        lastRefresh = Date.now();
        document.dispatchEvent(new Event("pricesupdated"));
      }
    } catch (e) { console.warn("Price refresh failed:", e); }
    refreshing = false;
  }
  setInterval(refreshPrices, REFRESH_MS);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - lastRefresh > REFRESH_MS) refreshPrices();
  });

  window.CATALOG = { imgFallback, driveId, photo, getGold, getPrices, priceOf, refreshPrices, diagnose, computeRaw, ready: load().then(() => document.dispatchEvent(new Event("catalogready"))) };
})();
