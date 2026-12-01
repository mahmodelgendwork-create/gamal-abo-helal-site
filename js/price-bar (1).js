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
    ar: { title: "أسعار الجرام اليوم", karat: "عيار", live: "تحديث مباشر", aging: "تحديث متأخر قليلًا", off: "آخر سعر محلي متاح", est: "تقدير من السعر العالمي — وليس سعر السوق المحلي", unavail: "أسعار تجار السوق المصري غير متاحة مؤقتًا. " },
    en: { title: "Today's price per gram", karat: "Karat", live: "Live", aging: "Slightly delayed", off: "Last available local price", est: "Estimate from the international price — NOT the local market price", unavail: "Egyptian dealer prices are temporarily unavailable. " }
  };
  let bar = null, last = null, lastAt = 0;

  const lang = () => ((window.I18N && window.I18N.currentLang && window.I18N.currentLang()) || document.documentElement.lang || "ar") === "en" ? "en" : "ar";

  function css() {
    if (document.getElementById("price-bar-css")) return;
    const s = document.createElement("style");
    s.id = "price-bar-css";
    s.textContent = `
      .price-bar{padding:26px 0;position:relative;z-index:2}
      .price-bar__in{box-sizing:border-box;width:min(var(--container,1180px),calc(100% - 28px));margin:0 auto;padding:20px 24px;display:flex;align-items:center;justify-content:space-between;gap:18px 26px;flex-wrap:wrap;
        position:relative;overflow:hidden;border-radius:30px;border:1px solid rgba(240,205,130,.22);
        background:
          radial-gradient(60% 150% at 100% 0%,rgba(228,187,181,.20) 0%,transparent 62%),
          radial-gradient(55% 140% at 0% 100%,rgba(214,170,80,.20) 0%,transparent 62%),
          linear-gradient(135deg,#2a1522 0%,#3a1e2e 48%,#211120 100%);
        box-shadow:0 16px 38px rgba(0,0,0,.32),inset 0 1px 0 rgba(255,255,255,.07)}
      .price-bar__in::before{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;
        background:linear-gradient(110deg,transparent 38%,rgba(255,255,255,.06) 50%,transparent 62%);background-size:250% 100%;animation:pbsheen 10s ease-in-out infinite}
      @keyframes pbsheen{0%{background-position:150% 0}60%,100%{background-position:-60% 0}}
      .price-bar__in>*{position:relative}
      .price-bar__head{display:flex;flex-direction:column;align-items:flex-start;gap:10px}
      .price-bar__title{display:inline-flex;align-items:center;gap:10px;font-family:var(--font-display,serif);font-size:1.15rem;color:#f6e7c8;white-space:nowrap}
      .price-bar__dot{width:10px;height:10px;border-radius:50%;background:#5fd08a;box-shadow:0 0 0 0 rgba(95,208,138,.6);animation:pbpulse 2s infinite}
      .price-bar.is-off .price-bar__dot{background:#e0a13c;animation:none}
      @keyframes pbpulse{70%{box-shadow:0 0 0 7px rgba(95,208,138,0)}100%{box-shadow:0 0 0 0 rgba(95,208,138,0)}}
      .price-bar__time{display:inline-block;color:rgba(248,238,233,.72);font-size:.82rem;padding:4px 13px;border-radius:999px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.08)}
      .price-bar__warn{color:#ffe2a8;background:rgba(224,161,60,.14);border:1px solid rgba(224,161,60,.45);font-size:.82rem;line-height:1.5;padding:6px 14px;border-radius:16px;max-width:360px}
      .price-bar__items{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;flex:1 1 420px;max-width:680px}
      .price-bar__item{--g1:#f7e3a6;--g2:#d8b25a;position:relative;display:flex;flex-direction:column;align-items:center;gap:6px;padding:16px 10px 14px;border-radius:24px;text-align:center;
        background:linear-gradient(160deg,rgba(255,255,255,.09) 0%,rgba(255,255,255,.03) 100%);
        border:1px solid rgba(255,255,255,.10);box-shadow:0 8px 20px rgba(0,0,0,.25),inset 0 1px 0 rgba(255,255,255,.10);transition:transform .25s ease,border-color .25s ease}
      .price-bar__item::after{content:"";position:absolute;inset:auto 22% 0 22%;height:2px;border-radius:2px;background:linear-gradient(90deg,transparent,var(--g2),transparent);opacity:.9}
      .price-bar__item:hover{transform:translateY(-3px);border-color:var(--g2)}
      .price-bar__item--24{--g1:#fbe9ad;--g2:#d9b04e}
      .price-bar__item--21{--g1:#fbdcd3;--g2:#dba094}
      .price-bar__item--18{--g1:#f3e8d0;--g2:#c9b284}
      .price-bar__badge{display:inline-block;padding:3px 14px;border-radius:999px;font-size:.8rem;font-weight:700;letter-spacing:.02em;color:#2b1a06;background:linear-gradient(135deg,var(--g1),var(--g2))}
      .price-bar__num{font-size:1.9rem;line-height:1.1;font-weight:800;font-variant-numeric:tabular-nums;direction:ltr;
        background:linear-gradient(180deg,var(--g1) 0%,var(--g2) 100%);-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent}
      .price-bar__cur{font-size:.78rem;color:rgba(248,238,233,.62)}
      @media(max-width:700px){.price-bar{padding:16px 0}.price-bar__in{padding:16px;border-radius:26px}.price-bar__head{align-items:center;width:100%;flex-direction:row;justify-content:space-between;flex-wrap:wrap}
        .price-bar__items{flex-basis:100%;max-width:none;gap:8px}.price-bar__item{padding:13px 4px 12px;border-radius:20px}.price-bar__num{font-size:1.28rem}.price-bar__badge{padding:2px 10px;font-size:.72rem}}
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
    const nf = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });   // 6,628  (use "ar-EG" here for Arabic-Indic digits ٦٬٦٢٨)
    const cell = (k) => last.gold[k] > 0
      ? `<div class="price-bar__item price-bar__item--${k}"><span class="price-bar__badge">${L.karat} ${k}</span><b class="price-bar__num">${nf.format(Math.round(last.gold[k]))}</b><span class="price-bar__cur">${cur}</span></div>` : "";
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
