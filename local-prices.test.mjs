import fs from "fs"; import assert from "assert";
const SRC = fs.readFileSync(new URL("../js/products.js", import.meta.url), "utf8");
const RD = Date; let NOW = RD.parse("2026-11-28T15:07:00Z");
globalThis.Date = class extends RD { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return NOW; } };
const mem = {}; globalThis.localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => (mem[k] = String(v)) };
globalThis.document = { hidden: false, addEventListener() {}, dispatchEvent() {} }; globalThis.Event = class { constructor(t) { this.type = t; } }; globalThis.setInterval = () => 0;

// ---- Daleelak metals feed. 21k and 24k asks, and 21k bids, are the REAL 28 Nov 2026 14:57Z quotes. 18k and the 24k/18k bids are reconstructed
// ---- from the real purity ratios (eDahab 18k ask 4967 and iSagha 4975.75 are real) so the test can run offline.
const OBS = "2026-11-28T14:57:00Z";
const seller = (n, buy, sell) => ({ seller: n, buy, sell });
const feed = () => ({ generatedAt: OBS, assets: [
  { id: "GOLD24K-EGP", observedAt: OBS, freshness: { stale: false }, global: { value: 6433.31 }, sellers: [seller("BTC", 6536, 6628.41), seller("GNT", 6560, 6623.59), seller("eDahab", 6600, 6623), seller("Goldady", 6575, 6654.76), seller("iSagha", 6566, 6634.25)] },
  { id: "GOLD21K-EGP", observedAt: OBS, freshness: { stale: false }, global: { value: 5629.15 }, sellers: [seller("BTC", 5719.4, 5800.6), seller("eDahab", 5775, 5795), seller("Goldady", 5753.66, 5822.92), seller("iSagha", 5745, 5805)] },
  { id: "GOLD18K-EGP", observedAt: OBS, freshness: { stale: false }, global: { value: 4825.0 }, sellers: [seller("BTC", 4902, 4971.3), seller("eDahab", 4950, 4967), seller("Goldady", 4931, 4991.07), seller("iSagha", 4924.5, 4975.75)] },
  { id: "SILVER999-EGP", market: "reference", observedAt: null, asOf: "2026-11-28", freshness: { stale: false }, directions: { buy: { best: { value: 80.75 } }, sell: { best: { value: 77 } } } }
] });
const net = { feed: feed(), status: 200, retryAfter: "120", xau: { price: 3650, updatedAt: "2026-11-28T15:05:30Z" }, xag: { price: 48, updatedAt: "2026-11-28T15:05:30Z" },
  fx: { result: "success", time_last_update_unix: RD.parse("2026-11-28T00:02:31Z") / 1000, time_next_update_unix: RD.parse("2026-11-29T00:33:01Z") / 1000, rates: { EGP: 54.82 } },
  snap: null, down: { local: false, intl: false }, calls: { local: 0 } };
globalThis.fetch = async (u) => {
  const ok = (j, st = 200) => ({ ok: st < 400, status: st, headers: { get: (h) => (h === "Retry-After" ? net.retryAfter : null) }, json: async () => j });
  if (u.includes("getdaleelak")) { net.calls.local++; if (net.down.local) throw new Error("offline"); return ok(net.feed, net.status); }
  if (net.down.intl && !u.includes("gold.json")) throw new Error("offline");
  if (u.includes("/price/XAU")) return ok(net.xau); if (u.includes("/price/XAG")) return ok(net.xag); if (u.includes("er-api")) return ok(net.fx);
  if (u.includes("gold.json")) return net.snap ? ok(net.snap) : ok({}, 404);
  throw new Error("unexpected " + u);
};
const cfg = (o) => ({ supabaseUrl: "PASTE_", workmanshipPerGram: { gold: 500, silver: 500 }, ...(o || {}) });
function fresh(o) { for (const k in mem) delete mem[k]; net.feed = feed(); net.status = 200; net.snap = null; net.down = { local: false, intl: false }; net.calls.local = 0; NOW = RD.parse("2026-11-28T15:07:00Z");
  net.xau = { price: 3650, updatedAt: "2026-11-28T15:05:30Z" }; net.xag = { price: 48, updatedAt: "2026-11-28T15:05:30Z" };
  globalThis.window = { SITE_CONFIG: cfg(o) }; (0, eval)(SRC); return window.CATALOG; }
const near = (a, b, e = 0.01) => assert(Math.abs(a - b) <= e, `${a} vs ${b}`);
let pass = 0, fail = 0; const t = async (n, fn) => { try { await fn(); pass++; console.log("  ok  " + n); } catch (e) { fail++; console.log("  FAIL " + n + "\n       " + e.message); } };

console.log("A. local market is the primary, displayed price");
await t("21k = median of dealers' customer-pays prices; kind local; direction; fresh; live", async () => {
  const C = fresh(), P = await C.getPrices(), D = window.PRICE_DIAG;
  near(P.gold[21], 5802.8); near(P.gold[24], 6628.41 / 2 + 6634.25 / 2 - 3.17 + 3.17, 6.0);   // median of 5 asks
  assert.strictEqual(P.meta.kind, "local"); assert.strictEqual(P.meta.isEstimate, false); assert.strictEqual(P.meta.status, "fresh"); assert.strictEqual(P.meta.live, true);
  assert.strictEqual(P.meta.updated, "2026-11-28T14:57:00.000Z"); assert(/customer pays/.test(P.meta.direction));
  const pv = P.provenance.gold[21]; assert.strictEqual(pv.kind, "local"); assert.strictEqual(pv.isEstimate, false); assert(/Daleelak/.test(pv.source)); assert(pv.updated && pv.status === "fresh" && pv.direction);
});
await t("24k median is exactly the median of the five asks (6628.41, 6623.59, 6623, 6654.76, 6634.25 -> 6628.41)", async () => { const C = fresh(); near((await C.getPrices()).gold[24], 6628.41); });
await t("dealer BUY prices are kept separately and never used as the displayed price", async () => {
  const C = fresh(); const P = await C.getPrices(), D = window.PRICE_DIAG;
  near(D.local.bid[21], 5749.33); near(D.local.ask[21], 5802.8); assert(D.local.bid[21] < D.local.ask[21]); near(P.gold[21], D.local.ask[21]);
});
await t("configured dealer (localGoldSeller: iSagha) uses that dealer's customer-pays price", async () => { const C = fresh({ localGoldSeller: "isagha" }); near((await C.getPrices()).gold[21], 5805); });
await t("workmanship stays out of the gram price; added only per product", async () => {
  const C = fresh(), P = await C.getPrices(); near(P.gold[21], 5802.8);
  assert.strictEqual(C.priceOf("gold", 21, 14, P), Math.round(14 * 5802.8 + 14 * 500));
});

console.log("B. international is a separate reference; difference is measured, not added");
await t("local vs international difference measured per karat (21k vs 5629.15-class international value)", async () => {
  const C = fresh(); await C.getPrices(); const cmp = window.PRICE_DIAG.comparison;
  near(cmp[21].international, 3650 / 31.1034768 * 54.82 * 21 / 24, 1e-6); near(cmp[21].diffEgp, 5802.8 - cmp[21].international, 1e-6);
  assert(cmp[21].diffPct > 2 && cmp[21].diffPct < 4.5);
  assert(Math.abs(window.PRICE_DIAG.daleelakGlobalCheck[21].diffPct) < 0.5, "our theoretical value agrees with Daleelak's own global value");
});
await t("displayed price does NOT change when the international price moves (only the comparison does)", async () => {
  const C = fresh(); const a = (await C.getPrices()).gold[21]; net.xau = { price: 3700, updatedAt: "2026-11-28T15:06:30Z" }; net.xag.updatedAt = net.xau.updatedAt;
  NOW += 5 * 60e3; const b = (await C.getPrices()).gold[21]; near(a, b, 1e-9);
});

console.log("C. never present an estimate as the Egyptian market price");
await t("local feed down, no snapshot, no cache -> international ESTIMATE, clearly flagged, not live", async () => {
  const C = fresh(); net.down.local = true; const P = await C.getPrices();
  assert.strictEqual(P.meta.kind, "estimate"); assert.strictEqual(P.meta.isEstimate, true); assert.strictEqual(P.meta.live, false);
  assert.strictEqual(P.provenance.gold[21].kind, "estimate"); assert(/NOT the Egyptian market price/.test(P.provenance.gold[21].direction));
  near(P.gold[21], 3650 / 31.1034768 * 54.82 * 21 / 24, 1e-6); assert(window.PRICE_DIAG.errors.some((e) => /ESTIMATE/.test(e)));
});
await t("local feed down but fresh snapshot exists -> local price from snapshot, labelled snapshot, not live", async () => {
  const C = fresh(); net.down.local = true; net.snap = { updated: "2026-11-28T15:00:00Z", localFeed: feed(), xauUsd: 3650, xagUsd: 48, usdEgp: 54.82, goldUpdatedAt: "2026-11-28T15:00:00Z" };
  const P = await C.getPrices(); assert.strictEqual(P.meta.kind, "local"); assert.strictEqual(P.meta.live, false); assert(/snapshot/.test(P.meta.source)); near(P.gold[21], 5802.8);
});
await t("local feed fails after a good read -> last valid LOCAL price kept, flagged stale (never swapped for international)", async () => {
  const C = fresh(); const a = await C.getPrices(); net.down.local = true; NOW += 10 * 60e3; const b = await C.getPrices();
  assert.strictEqual(b.meta.kind, "local"); assert.strictEqual(b.meta.isEstimate, false); near(b.gold[21], a.gold[21], 1e-9);
  assert.strictEqual(b.meta.status, "stale"); assert.strictEqual(b.meta.live, false);
});
await t("old local data (> 6 h, or feed says stale) is shown as stale, never live", async () => {
  const C = fresh(); NOW = RD.parse("2026-11-28T22:30:00Z"); net.xau.updatedAt = net.xag.updatedAt = "2026-11-28T22:29:00Z"; const P = await C.getPrices();
  assert.strictEqual(P.meta.status, "stale"); assert.strictEqual(P.meta.live, false);
  const C2 = fresh(); net.feed.assets[1].freshness = { stale: true }; const P2 = await C2.getPrices(); assert.strictEqual(P2.meta.status, "stale");
});

console.log("D. validation: reject bad data, keep the last valid result");
await t("missing karat -> rejected (no half-local mixture)", async () => { const C = fresh(); net.feed.assets = net.feed.assets.filter((a) => a.id !== "GOLD18K-EGP"); const P = await C.getPrices(); assert.strictEqual(P.meta.kind, "estimate"); });
await t("incorrect purity (21k not ~ 0.875 x 24k) -> rejected", async () => { const C = fresh(); net.feed.assets[1].sellers.forEach((s) => { s.sell *= 1.05; s.buy *= 1.05; }); const P = await C.getPrices(); assert.strictEqual(P.meta.kind, "estimate"); assert(window.PRICE_DIAG.errors.some((e) => /purity/.test(e))); });
await t("a quote with sell < buy is ignored", async () => { const C = fresh(); net.feed.assets[1].sellers.push(seller("Broken", 9000, 100)); near((await C.getPrices()).gold[21], 5802.8); });
await t("conflicting dealers are FLAGGED, not silently averaged away", async () => {
  const C = fresh(); net.feed.assets[1].sellers.push(seller("Outlier", 5900, 6100)); await C.getPrices(); const L = window.PRICE_DIAG.local;
  assert(L.conflicts.some((x) => /Outlier/.test(x)) && L.conflicts.some((x) => /disagree/.test(x))); assert(L.spreadPct > 1.5);
});
await t("unexpected >8% local jump is rejected; last valid price preserved", async () => {
  const C = fresh(); const a = await C.getPrices(); NOW += 5 * 60e3; net.feed.generatedAt = "2026-11-28T15:10:00Z";
  net.feed.assets.forEach((x) => { x.observedAt = "2026-11-28T15:09:00Z"; (x.sellers || []).forEach((s) => { s.sell *= 1.12; s.buy *= 1.12; }); });
  net.xau.updatedAt = net.xag.updatedAt = "2026-11-28T15:09:30Z"; const b = await C.getPrices(); near(b.gold[21], a.gold[21], 1e-9); assert(window.PRICE_DIAG.errors.some((e) => /jump|inconsistent/.test(e)));
});
await t("older local reading than the one held is ignored", async () => {
  const C = fresh(); const a = await C.getPrices(); NOW += 5 * 60e3; net.feed.assets.forEach((x) => { x.observedAt = "2026-11-28T14:00:00Z"; (x.sellers || []).forEach((s) => { s.sell += 20; s.buy += 20; }); });
  const b = await C.getPrices(); near(b.gold[21], a.gold[21], 1e-9);
});
await t("local price >10% away from international is rejected as inconsistent", async () => {
  const C = fresh(); net.xau = { price: 3000, updatedAt: "2026-11-28T15:05:30Z" }; const P = await C.getPrices();
  assert.notStrictEqual(P.meta.kind, "local"); assert(window.PRICE_DIAG.errors.some((e) => /inconsistent/.test(e)));
});
await t("HTTP 429 -> back off for Retry-After seconds, no hammering", async () => {
  const C = fresh(); net.status = 429; await C.getPrices(); const n = net.calls.local; NOW += 30e3; await C.getPrices(); assert.strictEqual(net.calls.local, n, "must not call again during back-off");
  NOW += 120e3; net.status = 200; await C.getPrices(); assert(net.calls.local > n);
});

console.log("E. silver, overrides");
await t("silver 999 = local daily reference; 925/800 derived from it and labelled derived", async () => {
  const C = fresh(), P = await C.getPrices();
  near(P.silver[999], 80.75); near(P.silver[925], 80.75 * 925 / 999); near(P.silver[800], 80.75 * 800 / 999);
  assert.strictEqual(P.provenance.silver[999].kind, "local"); assert.strictEqual(P.provenance.silver[925].kind, "derived"); assert.strictEqual(P.provenance.silver[999].status, "aging");
});
await t("no local silver -> silver is an international estimate and says so (gold stays local)", async () => {
  const C = fresh(); net.feed.assets = net.feed.assets.filter((a) => a.id !== "SILVER999-EGP"); const P = await C.getPrices();
  assert.strictEqual(P.provenance.silver[999].kind, "estimate"); assert.strictEqual(P.provenance.silver[999].isEstimate, true); assert.strictEqual(P.provenance.gold[21].kind, "local");
});
await t("manual override wins and is labelled override", async () => { const C = fresh({ goldPriceOverride: { 21: 6000 } }); const P = await C.getPrices(); assert.strictEqual(P.gold[21], 6000); assert.strictEqual(P.provenance.gold[21].kind, "override"); });
await t("no hidden adjustment is applied to local prices (percent/premium settings affect ONLY an international estimate)", async () => {
  const C = fresh({ goldPriceAdjustPercent: 5, goldPremiumEgp: 200 }); near((await C.getPrices()).gold[21], 5802.8);
});
console.log(`\n${pass} passed, ${fail} failed`); if (fail) process.exitCode = 1;
