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
     METAL PRICES PER GRAM (EGP)
       -> { gold:{24,21,18}, silver:{999,925,800}, raw, local, meta, provenance }

     THE PRICE SHOWN IS THE EGYPTIAN LOCAL-MARKET PRICE, not a converted international price.
       PRIMARY    Daleelak feed (getdaleelak.com, free, CORS-open, commercial use with a visible credit):
                  per-dealer quotes from licensed Egyptian sellers (BTC, eDahab, Goldady, iSagha ...).
                  Dealer "sell" = what a CUSTOMER PAYS per gram  <- this is the shop's gram price.
                  Dealer "buy"  = what a dealer pays a customer  <- kept separately, never mixed in.
       REFERENCE  International: gold-api.com XAU/XAG x open.er-api.com USD->EGP. Always computed separately so the
                  local-vs-international difference is MEASURED every refresh, never hard-coded.
       FALLBACKS  (1) fresh local snapshot in data/gold.json  (2) last valid local price in this browser (<= 24 h, flagged stale)
                  (3) international ESTIMATE - always flagged isEstimate, never labelled as the Egyptian market price.
     Workmanship (مصنعية) is added later per product in priceOf(); it is never part of a gram price.
     Every price carries provenance: source, time, direction, kind (local | derived | estimate | override), status.
     Support: type  PRICE_DIAG  in the browser console.
     ===================================================================================== */
  const GOLD_K = [24, 21, 18], SILVER_K = [999, 925, 800];
  const OZ = 31.1034768;                      // grams per troy ounce
  const REFRESH_MS = 5 * 60 * 1000, MIN = 60e3, HOUR = 3600e3;
  const LOCAL_URL = "https://getdaleelak.com/api/v1/feed.json?category=metals";
  const LIMITS = { xau: [200, 50000], xag: [2, 2000], egp: [5, 1000] };
  const METAL_AGE = { aging: 15 * MIN, stale: 60 * MIN, reject: 72 * HOUR };      // international tick
  const FX_AGE = { aging: 30 * HOUR, stale: 72 * HOUR, reject: 14 * 24 * HOUR };  // ExchangeRate-API open = daily
  const cfgNum = (k, d) => { const v = Number((window.SITE_CONFIG || {})[k]); return v > 0 ? v : d; };
  // Daleelak data age limits (it republishes roughly hourly). Change in js/config.js: localAgingMinutes / localStaleMinutes / localRejectHours
  const LOCAL_AGE = { get aging() { return cfgNum("localAgingMinutes", 180) * MIN; }, get stale() { return cfgNum("localStaleMinutes", 360) * MIN; }, get reject() { return cfgNum("localRejectHours", 24) * HOUR; } };
  const PURITY_24K = 1;                       // 24k fineness convention used for the goldsmith-dollar formula
  const MAX_JUMP = 0.08;                      // international tick / local price: ignore a >8% move (glitch guard)
  const LOCAL_INTL_GAP_MAX = 0.10;            // a local price >10% away from international is rejected as inconsistent (observed ~3%)
  const PURITY_TOL = 0.006, SPREAD_CONFLICT = 0.015, OUTLIER = 0.02;
  const FX_KEY = "gh_usd_egp_v1", LOCAL_KEY = "gh_local_gold_v2";
  const DIRECTION = "sell (what a customer pays per gram)";

  let lastGood = null, tick = null, fxState = null, fxRetryAt = 0, localRetryAt = 0, lastLocal = null;
  const diag = (window.PRICE_DIAG = { errors: [] });
  const note = (m) => { diag.errors.unshift(new Date().toISOString() + "  " + m); diag.errors.length = Math.min(diag.errors.length, 12); };
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  const inRange = (v, r) => Number.isFinite(v) && v >= r[0] && v <= r[1];
  const statusOf = (age, lim) => (age < lim.aging ? "fresh" : age < lim.stale ? "aging" : "stale");
  const worst = (a, b) => { const o = ["fresh", "aging", "unverified", "snapshot", "stale"]; return o[Math.max(o.indexOf(a), o.indexOf(b))]; };
  const median = (a) => { const v = a.slice().sort((x, y) => x - y), m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };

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


  /* =============================== LOCAL EGYPTIAN MARKET (Daleelak) =============================== */
  /* Turns a Daleelak "metals" feed (live, or the trimmed copy stored in data/gold.json) into validated local prices.
     Throws on anything it cannot trust: missing karat, no quotes, bad time, inconsistent purity. */
  function parseLocal(feed, cfg) {
    const byId = {}; ((feed && feed.assets) || []).forEach((a) => { if (a && a.id) byId[a.id] = a; });
    const ids = { 24: "GOLD24K-EGP", 21: "GOLD21K-EGP", 18: "GOLD18K-EGP" };
    const pick = String((cfg && cfg.localGoldSeller) || "").trim().toLowerCase();
    const ask = {}, bid = {}, quotes = {}, conflicts = [];
    let observed = Infinity, flaggedStale = false, spread = 0;
    GOLD_K.forEach((k) => {
      const a = byId[ids[k]];
      if (!a) throw new Error("local feed is missing " + k + "k");
      const at = Date.parse(a.observedAt);
      if (!Number.isFinite(at)) throw new Error("local feed has no valid time for " + k + "k");
      observed = Math.min(observed, at);
      if (a.freshness && a.freshness.stale) flaggedStale = true;
      const rows = (a.sellers || []).filter((r) => r && Number(r.sell) > 0 && Number(r.buy) > 0 && Number(r.sell) >= Number(r.buy));
      if (!rows.length) throw new Error("local feed has no dealer quotes for " + k + "k");
      const asks = rows.map((r) => Number(r.sell)), bids = rows.map((r) => Number(r.buy));
      const med = median(asks);
      rows.forEach((r) => { if (rows.length >= 3 && Math.abs(Number(r.sell) / med - 1) >= OUTLIER) conflicts.push(k + "k " + r.seller + " ask " + r.sell + " vs median " + med.toFixed(2)); });
      let chosenAsk = med, chosenBid = median(bids);
      if (pick) {
        const r = rows.find((x) => String(x.seller).toLowerCase().includes(pick));
        if (!r) throw new Error("configured localGoldSeller '" + cfg.localGoldSeller + "' has no " + k + "k quote");
        chosenAsk = Number(r.sell); chosenBid = Number(r.buy);
      }
      ask[k] = chosenAsk; bid[k] = chosenBid;
      quotes[k] = rows.map((r) => ({ seller: r.seller, ask: Number(r.sell), bid: Number(r.buy) }));
      spread = Math.max(spread, (Math.max.apply(null, asks) - Math.min.apply(null, asks)) / med);
    });
    // purity check: the three karats must be consistent with 24 : 21 : 18
    if (Math.abs(ask[21] / ask[24] - 21 / 24) > PURITY_TOL || Math.abs(ask[18] / ask[24] - 18 / 24) > PURITY_TOL) throw new Error("local karat prices are not consistent with 24:21:18 purity");
    const status = flaggedStale ? "stale" : statusOf(Date.now() - observed, LOCAL_AGE);
    if (spread > SPREAD_CONFLICT) conflicts.push("dealer asks disagree by " + (spread * 100).toFixed(2) + "% (min to max)");
    const out = { ask, bid, quotes, conflicts, spreadPct: spread * 100, observedAt: observed, status, seller: pick ? cfg.localGoldSeller : "median of dealers",
      generatedAt: Date.parse(feed.generatedAt) || null, globalRef: {} };
    GOLD_K.forEach((k) => { const g = byId[ids[k]].global; if (g && Number(g.value) > 0) out.globalRef[k] = Number(g.value); });
    out.mid = {}; GOLD_K.forEach((k) => (out.mid[k] = (ask[k] + bid[k]) / 2));     // marketMidPrice = midpoint of median buy and median sell
    const nq = Math.min.apply(null, GOLD_K.map((k) => quotes[k].length));
    out.confidence = status === "stale" || spread > SPREAD_CONFLICT || nq < 2 ? "low" : status === "fresh" && nq >= 3 ? "high" : "medium";
    // silver 999: Daleelak lists a daily REFERENCE (no per-dealer quotes, date-only time). 925/800 are derived from it, never invented.
    const s = byId["SILVER999-EGP"], sb = s && s.directions && s.directions.buy && s.directions.buy.best, ss = s && s.directions && s.directions.sell && s.directions.sell.best;
    if (sb && Number(sb.value) > 0) {
      const day = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
      const asOf = s.observedAt ? Date.parse(s.observedAt) : Date.parse(s.asOf + "T12:00:00+02:00");
      const stale = s.freshness && s.freshness.stale;
      const sStatus = stale ? "stale" : s.observedAt ? statusOf(Date.now() - asOf, LOCAL_AGE) : (day(asOf) === day(Date.now()) || day(asOf) === day(Date.now() - 24 * HOUR) ? "aging" : "stale");
      out.silver = { ask999: Number(sb.value), bid999: ss ? Number(ss.value) : null, asOf, status: sStatus, dateOnly: !s.observedAt };
    }
    return out;
  }

  async function getLocal(cfg) {
    const now = Date.now();
    if (now < localRetryAt) throw new Error("local feed: backing off until " + new Date(localRetryAt).toISOString());
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), 8000) : null;
    let j;
    try {
      const r = await fetch(LOCAL_URL, ctl ? { signal: ctl.signal, cache: "no-cache" } : { cache: "no-cache" });   // no-cache = revalidate with ETag
      if (r.status === 429) { const ra = Number(r.headers && r.headers.get && r.headers.get("Retry-After")) || 60; localRetryAt = now + ra * 1000; throw new Error("local feed rate-limited (HTTP 429)"); }
      if (!r.ok) throw new Error("local feed HTTP " + r.status);
      j = await r.json();
    } finally { if (t) clearTimeout(t); }
    const loc = parseLocal(j, cfg);
    if (lastLocal && now - lastLocal.gotAt < 6 * HOUR && loc.observedAt < lastLocal.observedAt) throw new Error("local feed is older than the price we already hold - ignored");
    if (lastLocal && now - lastLocal.gotAt < 6 * HOUR && Math.abs(loc.ask[21] / lastLocal.ask[21] - 1) > MAX_JUMP) throw new Error("implausible local jump vs last accepted price - ignored");
    loc.gotAt = now; loc.from = "live";
    lastLocal = loc; store.set(LOCAL_KEY, { observedAt: loc.observedAt, gotAt: now, ask: loc.ask, bid: loc.bid, silver: loc.silver || null, spreadPct: loc.spreadPct, seller: loc.seller });
    return loc;
  }

  /* last valid local price remembered by this browser (<= 24 h) - always flagged stale, never "live" */
  function cachedLocal() {
    const c = lastLocal || store.get(LOCAL_KEY);
    if (!c || !c.ask || !(c.ask[21] > 0) || !Number.isFinite(c.observedAt) || Date.now() - c.observedAt > LOCAL_AGE.reject) return null;
    return Object.assign({}, c, { quotes: {}, conflicts: [], status: "stale", confidence: "low", from: "browser cache" });
  }

  async function localFromSnapshot(cfg) {
    const j = await getJSON("data/gold.json?v=" + Math.floor(Date.now() / REFRESH_MS));
    if (!j.localFeed) throw new Error("snapshot has no local feed");
    const loc = parseLocal(j.localFeed, cfg);
    if (Date.now() - loc.observedAt > LOCAL_AGE.stale) throw new Error("snapshot local prices too old - ignored");
    loc.from = "snapshot (data/gold.json)"; loc.status = worst(loc.status, "snapshot"); if (loc.confidence === "high") loc.confidence = "medium"; return loc;
  }

  async function intlFromSnapshot() {
    const j = await getJSON("data/gold.json?v=" + Math.floor(Date.now() / REFRESH_MS));
    const at = Date.parse(j.goldUpdatedAt || j.updated);
    if (!Number.isFinite(at) || Date.now() - at > 3 * HOUR) throw new Error("international snapshot too old - ignored");
    if (!(inRange(Number(j.xauUsd), LIMITS.xau) && inRange(Number(j.xagUsd), LIMITS.xag) && inRange(Number(j.usdEgp), LIMITS.egp))) throw new Error("international snapshot incomplete");
    const raw = computeRaw(Number(j.xauUsd), Number(j.xagUsd), Number(j.usdEgp));
    return { gold: raw.gold, silver: raw.silver, inputs: { xauUsd: j.xauUsd, xagUsd: j.xagUsd, usdEgp: j.usdEgp }, meta: { live: false, status: "snapshot", updated: new Date(at).toISOString(), source: "data/gold.json (international)" } };
  }

  function applyAdjust(raw, c) {      // only ever applied to an international ESTIMATE; default 0
    const pctG = Number(c.goldPriceAdjustPercent) || 0, pctS = Number(c.silverPriceAdjustPercent) || 0, prem = Number(c.goldPremiumEgp) || 0;
    const gold = {}, silver = {};
    GOLD_K.forEach((k) => (gold[k] = raw.gold[k] * (1 + pctG / 100) + prem * (k / 24)));
    SILVER_K.forEach((k) => (silver[k] = raw.silver[k] * (1 + pctS / 100)));
    return { gold, silver };
  }

  async function getPrices() {
    const c = window.SITE_CONFIG || {};
    // 1) local market + 2) international reference, independently
    let local = null, intl = null;
    try { local = await getLocal(c); } catch (e) { note("local live: " + e.message); }
    try { intl = await fromMarket(); } catch (e) { note("international live: " + e.message); }
    if (!local) { try { local = await localFromSnapshot(c); } catch (e) { note("local snapshot: " + e.message); } }
    if (!local) local = cachedLocal();
    if (!intl) { try { intl = await intlFromSnapshot(); } catch (e) { note("international snapshot: " + e.message); } }

    // consistency: a local price far from international is suspicious -> do not use it; fall back to the last valid local price (flagged stale)
    let gap = null;
    if (local && intl && intl.gold[21] > 0) {
      gap = local.ask[21] / intl.gold[21] - 1;
      if (Math.abs(gap) > LOCAL_INTL_GAP_MAX) {
        note("local 21k is " + (gap * 100).toFixed(1) + "% away from international - rejected as inconsistent");
        const prev = cachedLocal();
        local = prev && Math.abs(prev.ask[21] / intl.gold[21] - 1) <= LOCAL_INTL_GAP_MAX ? prev : null;
      }
    }

    let out;
    if (local) {
      const gold = {}, silver = {}, provG = {}, provS = {};
      const src = "Daleelak (" + local.seller + ")" + (local.from === "live" ? "" : " - " + local.from);
      GOLD_K.forEach((k) => { gold[k] = local.ask[k]; provG[k] = { kind: "local", direction: DIRECTION, source: src, updated: new Date(local.observedAt).toISOString(), status: local.status, isEstimate: false }; });
      const sv = local.silver, intlSilver = intl && intl.silver;
      SILVER_K.forEach((k) => {
        if ((c.useLocalSilver || !intlSilver) && sv && sv.ask999 > 0) {
          silver[k] = k === 999 ? sv.ask999 : sv.ask999 * (k / 999);
          provS[k] = { kind: k === 999 ? "local" : "derived", direction: DIRECTION, source: "Daleelak silver 999 daily reference" + (k === 999 ? "" : " x " + k + "/999 (derived)"), updated: new Date(sv.asOf).toISOString(), status: sv.status, isEstimate: false };
        } else if (intlSilver) {
          silver[k] = intlSilver[k]; provS[k] = { kind: "estimate", direction: "international spot - an Egyptian silver reference has not been verified, so no local premium is applied", source: "gold-api.com x open.er-api.com", updated: intl.meta.updated, status: intl.meta.status, isEstimate: true };
        }
      });
      const st = worst(local.status, "fresh");
      out = { gold, silver, kind: "local", provenance: { gold: provG, silver: provS },
        meta: { kind: "local", confidence: local.confidence || "low", isEstimate: false, live: (st === "fresh" || st === "aging") && local.from === "live", status: st, updated: new Date(local.observedAt).toISOString(), source: src, direction: DIRECTION, from: local.from } };
    } else if (intl && c.allowInternationalEstimate !== false) {
      const adj = applyAdjust({ gold: intl.gold, silver: intl.silver }, c), provG = {}, provS = {};
      GOLD_K.forEach((k) => { provG[k] = { kind: "estimate", direction: "international spot converted to EGP - NOT the Egyptian market price", source: intl.meta.source, updated: intl.meta.updated, status: intl.meta.status, isEstimate: true }; });
      SILVER_K.forEach((k) => { provS[k] = Object.assign({}, provG[24]); });
      note("NO local Egyptian price available - showing an international ESTIMATE");
      out = { gold: adj.gold, silver: adj.silver, kind: "estimate", provenance: { gold: provG, silver: provS },
        meta: { kind: "estimate", confidence: "none", isEstimate: true, live: false, status: "estimate", updated: intl.meta.updated, source: intl.meta.source, direction: "international spot (estimate)", from: "international" } };
    } else if (lastGood && !(lastGood.kind === "local" && Date.now() - Date.parse(lastGood.meta.updated) > LOCAL_AGE.reject)) {
      out = Object.assign({}, lastGood, { meta: Object.assign({}, lastGood.meta, { live: false, status: "stale" }) });
    } else {
      out = { gold: {}, silver: {}, kind: "none", provenance: { gold: {}, silver: {} }, meta: { kind: "none", isEstimate: false, live: false, status: "none", updated: null, source: "none", unavailable: true } };
    }
    if (out.kind !== "none" && out !== lastGood && (local || intl)) { lastGood = out; diag.lastRefresh = new Date().toISOString(); }

    const raw = intl ? { gold: Object.assign({}, intl.gold), silver: Object.assign({}, intl.silver) } : null;
    const og = c.goldPriceOverride || {}, os = c.silverPriceOverride || {};
    const gold = Object.assign({}, out.gold), silver = Object.assign({}, out.silver);
    GOLD_K.forEach((k) => { if (og[k] > 0) { gold[k] = og[k]; out.provenance.gold[k] = { kind: "override", source: "js/config.js goldPriceOverride", direction: "manual", status: "manual", isEstimate: false, updated: null }; } });
    SILVER_K.forEach((k) => { if (os[k] > 0) { silver[k] = os[k]; out.provenance.silver[k] = { kind: "override", source: "js/config.js silverPriceOverride", direction: "manual", status: "manual", isEstimate: false, updated: null }; } });

    // measured local-vs-international difference (never an input to the price)
    const cmp = {};
    if (local && raw) GOLD_K.forEach((k) => { cmp[k] = { local: local.ask[k], international: raw.gold[k], diffEgp: local.ask[k] - raw.gold[k], diffPct: (local.ask[k] / raw.gold[k] - 1) * 100 }; });
    const dalGlobal = {}; if (local && local.globalRef) GOLD_K.forEach((k) => { if (local.globalRef[k] && raw) dalGlobal[k] = { daleelak: local.globalRef[k], ours: raw.gold[k], diffPct: (local.globalRef[k] / raw.gold[k] - 1) * 100 }; });
    // implied goldsmith dollar = local 24k x 31.1034768 / (XAU x purity24k). Diagnostic only - never used to build a displayed price.
    let gsd = null;
    if (local && intl && intl.inputs && intl.inputs.xauUsd > 0) {
      const xau = intl.inputs.xauUsd, skew = Number.isFinite(intl.inputs.xauUpdatedAt) ? (local.observedAt - intl.inputs.xauUpdatedAt) / MIN : null, v = (local.ask[24] * OZ) / (xau * PURITY_24K);
      gsd = { value: v, basis: "24k dealer SELL (customer pays)", fromMid: (local.mid ? (local.mid[24] * OZ) / (xau * PURITY_24K) : null), xauUsd: xau, skewMinutes: skew,
        synchronized: skew !== null && Math.abs(skew) <= 30, generalUsdEgp: intl.inputs.usdEgp, vsGeneralPct: intl.inputs.usdEgp ? (v / intl.inputs.usdEgp - 1) * 100 : null };
    }
    Object.assign(diag, intl ? intl.inputs || {} : {}, {
      goldsmithDollar: gsd, confidence: out.meta.confidence || "none",
      dealer: local ? { buy: local.bid, sell: local.ask, mid: local.mid || null } : null,
      providers: { local: local ? { name: "Daleelak", sellers: Object.keys(local.quotes || {}).length ? (local.quotes[21] || []).map((x) => x.seller) : [], feedGeneratedAt: local.generatedAt || null, observedAt: local.observedAt, confidence: local.confidence } : null,
        international: intl ? { name: "gold-api.com", xauUpdatedAt: (intl.inputs || {}).xauUpdatedAt || null } : null, fx: intl ? { name: "open.er-api.com", fxUpdatedAt: (intl.inputs || {}).fxUpdatedAt || null } : null },
      kind: out.meta.kind, isEstimate: out.meta.isEstimate, source: out.meta.source, status: out.meta.status, dataTime: out.meta.updated, direction: out.meta.direction,
      local: local ? { from: local.from, status: local.status, observedAt: local.observedAt, seller: local.seller, ask: local.ask, bid: local.bid, spreadPct: local.spreadPct, quotes: local.quotes, conflicts: local.conflicts, silver: local.silver || null } : null,
      international: raw ? { raw: { 24: raw.gold[24], 21: raw.gold[21], 18: raw.gold[18], silver999: raw.silver[999] }, source: intl.meta.source, status: intl.meta.status } : null,
      comparison: cmp, daleelakGlobalCheck: dalGlobal,
      final: { 24: gold[24], 21: gold[21], 18: gold[18], silver999: silver[999] }, provenance: out.provenance,
      overrides: { gold: og, silver: os }
    });
    return { gold, silver, raw, local, provenance: out.provenance, meta: out.meta };
  }
  const getGold = async () => (await getPrices()).gold;   // kept for older callers

  /* Diagnostic: compare the international (raw) 21k with ANY verified local 21k reference (customer-pays direction).
     implied USD/EGP = (ref21 x 31.1034768) / (XAU x 21/24). Only an implied number: a local premium gives the same gap. */
  function diagnose(ref21, opt) {
    const o = opt || {};
    const xau = Number(o.xauUsd || diag.xauUsd), fx = Number(o.usdEgp || diag.usdEgp);
    if (!(xau > 0) || !(fx > 0) || !(ref21 > 0)) return null;
    const raw21 = computeRaw(xau, 1, fx).gold[21];
    const diff = ref21 - raw21, implied = (ref21 * OZ) / (xau * 21 / 24);
    return { xauUsd: xau, usdEgpUsed: fx, raw21, ref21, diffEgp: diff, diffPct: (diff / raw21) * 100, impliedUsdEgp: implied, impliedVsUsedPct: (implied / fx - 1) * 100 };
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
