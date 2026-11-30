// Writes data/gold.json: the FALLBACK snapshot used by the website only when the live browser request fails.
// It stores the RAW INTERNATIONAL prices (no local-market adjustment, no workmanship) plus the real source timestamps,
// so the website can judge how fresh the data really is.
//   24k = XAU/USD per troy ounce / 31.1034768 x USD->EGP ; 21k = 24k x 21/24 ; 18k = 24k x 18/24
//   silver: XAG is pure silver -> 999 = x0.999, 925 = x0.925, 800 = x0.8
import { writeFileSync, mkdirSync } from "node:fs";
const OZ = 31.1034768;
const get = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`${u} -> ${r.status}`); return r.json(); };
const gold = await get("https://api.gold-api.com/price/XAU");
const silver = await get("https://api.gold-api.com/price/XAG");
const fx = await get("https://open.er-api.com/v6/latest/USD");
const xau = Number(gold.price), xag = Number(silver.price), egp = Number(fx.rates && fx.rates.EGP);
const xauAt = Date.parse(gold.updatedAt), xagAt = Date.parse(silver.updatedAt), fxAt = Number(fx.time_last_update_unix) * 1000;
const ok = (v, a, b) => Number.isFinite(v) && v >= a && v <= b;
if (!ok(xau, 200, 50000) || !ok(xag, 2, 2000) || !ok(egp, 5, 1000) || fx.result !== "success") throw new Error("Bad market data " + JSON.stringify({ xau, xag, egp, result: fx.result }));
if (!Number.isFinite(xauAt) || !Number.isFinite(xagAt) || Date.now() - Math.min(xauAt, xagAt) > 72 * 3600e3) throw new Error("Metal price timestamp missing or older than 72 h - not writing");
const g24 = (xau / OZ) * egp, s100 = (xag / OZ) * egp, r4 = (n) => Math.round(n * 1e4) / 1e4;
const out = {
  updated: new Date().toISOString(),                         // when this file was written
  goldUpdatedAt: new Date(Math.min(xauAt, xagAt)).toISOString(), // when the metal prices were actually quoted
  fxUpdatedAt: new Date(fxAt).toISOString(),                 // when the USD->EGP rate was actually published
  source: "gold-api.com XAU/XAG x open.er-api.com EGP (raw international, no local adjustment)",
  xauUsd: xau, xagUsd: xag, usdEgp: egp,
  prices: { 24: r4(g24), 21: r4(g24 * 21 / 24), 18: r4(g24 * 18 / 24) },
  silver: { 999: r4(s100 * 0.999), 925: r4(s100 * 0.925), 800: r4(s100 * 0.8) }
};
mkdirSync("data", { recursive: true });
writeFileSync("data/gold.json", JSON.stringify(out, null, 2) + "\n");
console.log(out);
