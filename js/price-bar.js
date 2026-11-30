/**
 * HOME PAGE GOLD PRICE BAR
 * ------------------------
 * Self-contained: injects its own bar (and its own CSS) right before the featured-products
 * section on the home page. Needs js/products.js (window.CATALOG / window.PRICES).
 * Updates by itself every 5 minutes. Add it with ONE line in index.html:
 *   <script src="js/price-bar.js"></script>      (after js/main.js)
 *
 * Edit the words in the T block below. Colours of the three karat cards are in the css() function.
 */
(function () {
  const REFRESH_MS = 5 * 60 * 1000;
  const GOLD = [24, 21, 18];
  const T = {
    ar: { title: "أسعار الجرام اليوم", karat: "عيار", live: "تحديث مباشر", aging: "تحديث متأخر قليلًا", off: "آخر سعر محلي متاح", est: "تقدير من السعر العالمي — وليس سعر السوق المحلي", unavail: "أسعار تجار السوق المصري غير متاحة مؤقتًا. ", by: "الأسعار من" },
    en: { title: "Today's price per gram", karat: "Karat", live: "Live", aging: "Slightly delayed", off: "Last available local price", est: "Estimate from the international price — NOT the local market price", unavail: "Egyptian dealer prices are temporarily unavailable. ", by: "Prices by" }
  };
  let bar = null, last = null, lastAt = 0;

  const lang = () => ((window.I18N && window.I18N.currentLang && window.I18N.currentLang()) || document.documentElement.lang || "ar") === "en" ? "en" : "ar";

  function css() {
    if (document.getElementById("price-bar-css")) return;
    const s = document.createElement("style");
    s.id = "price-bar-css";
    s.textContent = `
      .price-bar{padding:24px 0;position:relative;z-index:2}
      .price-bar__in{box-sizing:border-box;width:min(var(--container,1180px),calc(100% - 28px));margin:0 auto;padding:18px 22px;display:flex;align-items:center;justify-content:space-between;gap:16px 22px;flex-wrap:wrap;
        position:relative;overflow:hidden;border-radius:28px;border:1px solid rgba(228,187,181,.30);
        background:
          radial-gradient(70% 140% at 100% 0%,rgba(228,187,181,.22) 0%,transparent 60%),
          radial-gradient(60% 130% at 0% 100%,rgba(201,162,75,.22) 0%,transparent 60%),
          linear-gradient(135deg,#2c1623 0%,#3b2030 48%,#231220 100%);
        box-shadow:0 14px 34px rgba(0,0,0,.30),inset 0 1px 0 rgba(255,255,255,.07)}
      .price-bar__in::before{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;
        background:linear-gradient(110deg,transparent 38%,rgba(255,255,255,.07) 50%,transparent 62%);background-size:250% 100%;animation:pbsheen 9s ease-in-out infinite}
      @keyframes pbsheen{0%{background-position:150% 0}60%,100%{background-position:-60% 0}}
      .price-bar__in>*{position:relative}
      .price-bar__head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
      .price-bar__title{display:inline-flex;align-items:center;gap:9px;padding:8px 16px;border-radius:999px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.10);
        font-family:var(--font-display,serif);color:var(--accent-hi,#f5dad5);font-size:1.02rem;white-space:nowrap}
      .price-bar__dot{width:9px;height:9px;border-radius:50%;background:#5fd08a;box-shadow:0 0 0 0 rgba(95,208,138,.6);animation:pbpulse 2s infinite}
      .price-bar.is-off .price-bar__dot{background:#e0a13c;animation:none}
      @keyframes pbpulse{70%{box-shadow:0 0 0 7px rgba(95,208,138,0)}100%{box-shadow:0 0 0 0 rgba(95,208,138,0)}}
      .price-bar__time{color:var(--cream-dim,rgba(248,238,233,.72));font-size:.85rem;padding:4px 12px;border-radius:999px;background:rgba(0,0,0,.18)}
      .price-bar__warn{color:#ffe2a8;background:rgba(224,161,60,.16);border:1px solid rgba(224,161,60,.45);font-size:.82rem;line-height:1.5;padding:6px 14px;border-radius:16px}
      .price-bar__items{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;flex:1 1 380px;max-width:640px}
      .price-bar__item{display:flex;align-items:center;gap:12px;padding:12px 16px;border-radius:22px;box-shadow:0 6px 16px rgba(0,0,0,.25),inset 0 1px 0 rgba(255,255,255,.45);transition:transform .25s ease}
      .price-bar__item:hover{transform:translateY(-2px)}
      .price-bar__badge{flex:0 0 auto;width:42px;height:42px;border-radius:50%;display:grid;place-items:center;font-weight:800;font-size:1.05rem;background:rgba(0,0,0,.20);box-shadow:inset 0 0 0 2px rgba(255,255,255,.35)}
      .price-bar__txt{min-width:0;line-height:1.25}
      .price-bar__txt small{display:block;font-size:.76rem;opacity:.78}
      .price-bar__txt b{font-size:1.28rem;font-weight:800;white-space:nowrap}
      .price-bar__txt i{font-style:normal;font-size:.78rem;opacity:.8;margin-inline-start:4px}
      .price-bar__item--24{background:linear-gradient(145deg,#f6d77e 0%,#d3aa4a 55%,#b08832 100%);color:#2e1d04}
      .price-bar__item--21{background:linear-gradient(145deg,#f8dfda 0%,#e4bbb5 55%,#c98f88 100%);color:#3c1822}
      .price-bar__item--18{background:linear-gradient(145deg,#f1e6d3 0%,#d9c7a9 55%,#b9a17d 100%);color:#30250f}
      .price-bar__by{color:var(--cream-dim,rgba(248,238,233,.72));font-size:.78rem;padding:5px 12px;border-radius:999px;background:rgba(0,0,0,.18)}
      .price-bar__by a{color:inherit;text-decoration:underline;text-underline-offset:3px}
      @media(max-width:700px){.price-bar{padding:16px 0}.price-bar__in{padding:16px;border-radius:24px}.price-bar__items{flex-basis:100%;max-width:none;gap:8px}
        .price-bar__item{flex-direction:column;text-align:center;gap:6px;padding:12px 6px;border-radius:20px}.price-bar__txt b{font-size:1.08rem}.price-bar__badge{width:36px;height:36px;font-size:.95rem}}
      @media(prefers-reduced-motion:reduce){.price-bar__in::before,.price-bar__dot{animation:none}.price-bar__item{transition:none}}`;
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
    bar.setAttribute("aria-label", "gold prices");
    section.parentNode.insertBefore(bar, section);
    css();
    return true;
  }

  function render() {
    if (!mount() || !last) return;
    const L = T[lang()], c = (window.SITE_CONFIG && window.SITE_CONFIG.currency) || { ar: "ج.م", en: "EGP" };
    const cur = c[lang()] || c.en;
    const nf = new Intl.NumberFormat(lang() === "ar" ? "ar-EG" : "en-US", { maximumFractionDigits: 0 });
    const cell = (k) => last.gold[k] > 0
      ? `<div class="price-bar__item price-bar__item--${k}"><span class="price-bar__badge">${nf.format(k)}</span><div class="price-bar__txt"><small>${L.karat} ${nf.format(k)}</small><b>${nf.format(Math.round(last.gold[k]))}</b><i>${cur}</i></div></div>` : "";
    const m = last.meta || {}, est = m.kind === "estimate", st = m.status || "";
    // Safety labels stay: they only appear when the price is NOT a fresh local dealer price.
    const warn = est ? (m.unavailable ? L.unavail : "") + L.est : st === "fresh" ? "" : st === "aging" ? L.aging : L.off;
    const live = !!m.live && !est && st === "fresh";
    const when = m.updated ? new Date(m.updated) : null;
    const time = when && !isNaN(when) ? when.toLocaleTimeString(lang() === "ar" ? "ar-EG" : "en-US", { hour: "2-digit", minute: "2-digit" }) : "";
    bar.classList.toggle("is-off", !live);
    bar.title = (m.source || "") + (m.direction ? " — " + m.direction : "");
    bar.innerHTML = `<div class="price-bar__in">
      <div class="price-bar__head">
        <div class="price-bar__title"><span class="price-bar__dot"></span>${L.title}</div>
        ${time ? `<span class="price-bar__time">${time}</span>` : ""}
        ${warn ? `<span class="price-bar__warn">${warn}</span>` : ""}
      </div>
      <div class="price-bar__items">${GOLD.map(cell).join("")}</div>
      <div class="price-bar__by">${L.by} <a href="https://getdaleelak.com" target="_blank" rel="noopener">Daleelak</a>${est ? ' · <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener">Exchange Rate API</a>' : ""}</div>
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
