/**
 * HOME PAGE GOLD & SILVER PRICE BAR
 * ---------------------------------
 * Self-contained: injects its own bar (and its own CSS) right before the featured-products
 * section on the home page. Needs js/products.js (window.CATALOG / window.PRICES).
 * Updates by itself every 5 minutes. Add it with ONE line in index.html:
 *   <script src="js/price-bar.js"></script>      (after js/main.js)
 */
(function () {
  const REFRESH_MS = 5 * 60 * 1000;
  const GOLD = [24, 21, 18], SILVER = [999, 925, 800];
  const T = {
    ar: { title: "أسعار الجرام اليوم", gold: (k) => "ذهب عيار " + k, silver: (k) => "فضة " + k, live: "تحديث مباشر", aging: "تحديث متأخر قليلًا", at: "وقت السعر", off: "آخر سعر محلي متاح", local: "سعر السوق المصري (بيع للعميل)", est: "تقدير من السعر العالمي — وليس سعر السوق المحلي", unavail: "أسعار تجار السوق المصري غير متاحة مؤقتًا. ", by: "الأسعار من", note: "الأسعار استرشادية وقت الطلب، ويؤكد المحل السعر النهائي قبل التسليم." },
    en: { title: "Today's price per gram", gold: (k) => "Gold " + k + "K", silver: (k) => "Silver " + k, live: "Live", aging: "Slightly delayed", at: "Price time", off: "Last available local price", local: "Egyptian market price (customer pays)", est: "Estimate from the international price — NOT the local market price", unavail: "Egyptian dealer prices are temporarily unavailable. ", by: "Prices by", note: "Prices are indicative; the shop confirms the final price before delivery." }
  };
  let bar = null, last = null, lastAt = 0;

  const lang = () => ((window.I18N && window.I18N.currentLang && window.I18N.currentLang()) || document.documentElement.lang || "ar") === "en" ? "en" : "ar";

  function css() {
    if (document.getElementById("price-bar-css")) return;
    const s = document.createElement("style");
    s.id = "price-bar-css";
    s.textContent = `
      .price-bar{background:var(--panel,#1d1018);border-top:1px solid var(--line,rgba(228,187,181,.24));border-bottom:1px solid var(--line,rgba(228,187,181,.24));padding:14px 0;position:relative;z-index:2}
      .price-bar__in{max-width:var(--container,1180px);margin:0 auto;padding:0 20px;display:flex;align-items:center;gap:18px;flex-wrap:wrap;justify-content:space-between}
      .price-bar__title{font-family:var(--font-display,serif);color:var(--accent,#e4bbb5);font-size:1.05rem;white-space:nowrap;display:flex;align-items:center;gap:8px}
      .price-bar__dot{width:8px;height:8px;border-radius:50%;background:#5fd08a;box-shadow:0 0 0 0 rgba(95,208,138,.6);animation:pbpulse 2s infinite}
      .price-bar.is-off .price-bar__dot{background:#c9a24b;animation:none}
      @keyframes pbpulse{70%{box-shadow:0 0 0 7px rgba(95,208,138,0)}100%{box-shadow:0 0 0 0 rgba(95,208,138,0)}}
      .price-bar__items{display:flex;gap:10px;overflow-x:auto;flex:1;min-width:0;scrollbar-width:none;padding:2px 0}
      .price-bar__items::-webkit-scrollbar{display:none}
      .price-bar__item{flex:0 0 auto;border:1px solid var(--line-soft,rgba(247,237,233,.1));background:var(--card,#2e1a27);padding:6px 14px;text-align:center;line-height:1.35}
      .price-bar__item small{display:block;color:var(--cream-dim,rgba(248,238,233,.68));font-size:.78rem}
      .price-bar__item b{color:var(--accent-hi,#f5dad5);font-size:1.05rem;font-weight:700}
      .price-bar__item--silver b{color:var(--cream,#f8eee9)}
      .price-bar__meta{color:var(--cream-dim,rgba(248,238,233,.68));font-size:.78rem;line-height:1.5}
      @media(max-width:640px){.price-bar__in{gap:10px}.price-bar__meta{width:100%}}`;
    document.head.appendChild(s);
  }

  function mount() {
    if (bar) return true;
    const grid = document.getElementById("featured-products");
    if (!grid) return false;                                   // not the home page
    const section = grid.closest("section") || grid;
    bar = document.createElement("section");
    bar.className = "price-bar";
    bar.id = "gold-price-bar";
    bar.setAttribute("aria-label", "gold and silver prices");
    section.parentNode.insertBefore(bar, section);
    css();
    return true;
  }

  function render() {
    if (!mount() || !last) return;
    const L = T[lang()], c = (window.SITE_CONFIG && window.SITE_CONFIG.currency) || { ar: "ج.م", en: "EGP" };
    const cur = c[lang()] || c.en;
    const nf = new Intl.NumberFormat(lang() === "ar" ? "ar-EG" : "en-US", { maximumFractionDigits: 0 });
    const cell = (label, v, cls) => v > 0
      ? `<div class="price-bar__item ${cls}"><small>${label}</small><b>${nf.format(Math.round(v))}</b> <small style="display:inline">${cur}</small></div>` : "";
    const m = last.meta || {}, st = m.status || "", live = !!m.live, est = m.kind === "estimate";
    const state = est ? (m.unavailable ? L.unavail : "") + L.est : (L.local + " · " + (st === "fresh" ? L.live : st === "aging" ? L.aging : L.off));
    const label = state;
    const when = last.meta && last.meta.updated ? new Date(last.meta.updated) : null;
    const time = when && !isNaN(when) ? when.toLocaleTimeString(lang() === "ar" ? "ar-EG" : "en-US", { hour: "2-digit", minute: "2-digit" }) : "";
    bar.classList.toggle("is-off", !live);
    bar.title = (m.source || "") + (m.direction ? " — " + m.direction : "");
    bar.innerHTML = `<div class="price-bar__in">
      <div class="price-bar__title"><span class="price-bar__dot"></span>${L.title}</div>
      <div class="price-bar__items">
        ${GOLD.map((k) => cell(L.gold(k), last.gold[k], "")).join("")}
        ${SILVER.map((k) => cell(L.silver(k), last.silver[k], "price-bar__item--silver")).join("")}
      </div>
      <div class="price-bar__meta">${label}${time ? " · " + L.at + " " + time : ""}<br>${L.note}<br>${L.by} <a href="https://getdaleelak.com" target="_blank" rel="noopener" style="color:inherit;opacity:.8">Daleelak</a>${est ? ' · <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener" style="color:inherit;opacity:.8">Rates By Exchange Rate API</a>' : ""}</div>
    </div>`;
  }

  function show(p) {
    if (p && p.meta && p.meta.unavailable && p.raw && p.raw.gold && p.raw.gold[21] > 0)
      p = { gold: p.raw.gold, silver: p.raw.silver, meta: { kind: "estimate", status: "estimate", live: false, unavailable: true, updated: null } };
    if (!p || !p.gold || !(p.gold[21] > 0)) return;
    last = p; lastAt = Date.now(); render();
  }

  async function pull() {
    try { show(window.PRICES || (window.CATALOG && (await window.CATALOG.getPrices()))); } catch (e) { /* keep the old numbers */ }
  }

  function start() {
    document.addEventListener("pricesupdated", () => show(window.PRICES));
    document.addEventListener("catalogready", () => { if (window.PRICES) show(window.PRICES); else pull(); });
    document.addEventListener("langchange", render);
    // safety net: if the catalog never loaded (e.g. database down) the bar still refreshes itself
    setInterval(async () => {
      if (Date.now() - lastAt > REFRESH_MS + 20000 && window.CATALOG) {
        try { show(await window.CATALOG.getPrices()); } catch (e) {}
      }
    }, 60 * 1000);
    if (window.PRICES) show(window.PRICES);
    else if (window.CATALOG) window.CATALOG.ready.then(() => { if (!last) pull(); });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
