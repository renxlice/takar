import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  SHOP_PRESETS,
  getPresetShopDataset,
  normInv,
  fitRidgeModel,
  computeNewsvendorBatch,
  runShopForecastAndBacktest,
  analyzeDeliveryMargins,
  buildSurplusRescuePlan,
  csvSafeCell,
  exportPrepSheetCsv,
  parsePosCsv,
  SAMPLE_CSV_TEMPLATE
} from "../src/engine.js";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");

// 1. Inverse Normal CDF accuracy checks (Acklam approximation)
assert.ok(Math.abs(normInv(0.5)) < 1e-6, "normInv(0.5) must be 0");
assert.ok(Math.abs(normInv(0.8413447) - 1.0) < 1e-4, "normInv(0.8413) must be ~1.0");
assert.ok(Math.abs(normInv(0.1586553) + 1.0) < 1e-4, "normInv(0.1587) must be ~-1.0");
assert.ok(Math.abs(normInv(0.95) - 1.64485) < 1e-3, "normInv(0.95) must be ~1.645");

// 2. Ridge regression exact recovery on synthetic linear data
const X = [];
const y = [];
for (let i = 0; i < 40; i++) {
  const wk = i % 7 >= 5 ? 1 : 0;
  const rain = i % 4 === 0 ? 1 : 0;
  const ev = i % 10 === 0 ? 1 : 0;
  X.push([1, wk, 0, rain, ev, i / 40]);
  y.push(40 + 18 * wk - 14 * rain + 12 * ev);
}
const fitted = fitRidgeModel(X, y, 0.01);
assert.ok(Math.abs(fitted.weights[0] - 40) < 0.5, `Bias weight off: ${fitted.weights[0]}`);
assert.ok(Math.abs(fitted.weights[1] - 18) < 0.5, `Weekend weight off: ${fitted.weights[1]}`);
assert.ok(Math.abs(fitted.weights[3] + 14) < 0.5, `Rain weight off: ${fitted.weights[3]}`);

// 3. Newsvendor Critical Ratio monotonicity: higher margin -> higher optimal batch Q*
const highMargin = computeNewsvendorBatch(40, 5, 10.0, 2.0, 0.5);
const thinMargin = computeNewsvendorBatch(40, 5, 5.0, 3.8, 0.0);
assert.ok(highMargin.criticalRatio > thinMargin.criticalRatio, "Higher margin SKU must have higher Critical Ratio");
assert.ok(highMargin.optimalQ > thinMargin.optimalQ, "Higher margin SKU must recommend larger optimal batch");

// 4. Weather & Event responsiveness across ALL 3 preset local shops + Out-of-Sample Backtest beats baselines!
for (const spec of SHOP_PRESETS) {
  const shop = getPresetShopDataset(spec.id);
  const sunny = runShopForecastAndBacktest(shop, { dow: 5, weatherId: "sunny", eventId: "campus" });
  const storm = runShopForecastAndBacktest(shop, { dow: 1, weatherId: "storm", eventId: "normal" });

  assert.ok(
    sunny.summary.totalOptimalUnits > storm.summary.totalOptimalUnits,
    `${spec.id}: Sunny event day (${sunny.summary.totalOptimalUnits}) must forecast higher prep than stormy Tuesday (${storm.summary.totalOptimalUnits})`
  );

  // Strict Out-of-Sample Backtest (Days 22..28): Takar ML MUST outperform Gut-Feel Overprep AND Yesterday Copy on profit!
  const [btTakar, btMa7, btYest, btGut] = sunny.backtest.rows;
  assert.ok(
    btTakar.profit > btGut.profit,
    `${spec.id}: Takar backtest profit ($${btTakar.profit}) must beat Gut-Feel ($${btGut.profit})`
  );
  assert.ok(
    btTakar.profit > btYest.profit,
    `${spec.id}: Takar backtest profit ($${btTakar.profit}) must beat Naive Yesterday ($${btYest.profit})`
  );
  assert.ok(
    btTakar.profit > btMa7.profit,
    `${spec.id}: Takar backtest profit ($${btTakar.profit}) must beat 7-Day Moving Avg ($${btMa7.profit})`
  );
  assert.ok(
    btTakar.wasteRatePct < btGut.wasteRatePct,
    `${spec.id}: Takar waste rate (${btTakar.wasteRatePct}%) must beat Gut-Feel (${btGut.wasteRatePct}%)`
  );
}

// 5. Delivery Commission & Inflation Margin X-Ray detects money-losing delivery items accurately
const kampus = getPresetShopDataset("kampus-bento");
const margin30 = analyzeDeliveryMargins(kampus.skus, { commissionRate: 0.30, paymentFee: 0.25, inflationPct: 10 });
assert.ok(margin30.bleedingCount >= 1, "At 30% commission + 10% inflation, thin-margin protein bowls must flag as bleeding money");
for (const item of margin30.items) {
  assert.ok(item.safeDeliveryPrice >= item.price, `Safe delivery price must cover commissions for ${item.name}`);
}

// 6. Closing-Hour Surplus Rescue never prices below marginal packaging+handling floor
const sora = getPresetShopDataset("sora-bakery");
const rescue = buildSurplusRescuePlan(
  sora.name,
  sora.skus,
  { "butter-croissant": 8, "sourdough-loaf": 4 },
  70, // Extreme 70% discount request
  sora.pickupWindow
);
assert.strictEqual(rescue.totalUnits, 12);
assert.ok(rescue.totalRescueCash > 0 && rescue.totalFoodKg > 0 && rescue.co2SavedKg > 0);
for (const line of rescue.lines) {
  assert.ok(line.rescuePrice >= line.floorPrice, `Rescue price ($${line.rescuePrice}) must NEVER drop below floor ($${line.floorPrice})`);
}
assert.ok(rescue.whatsappEn.includes("0% app fees"), "WhatsApp EN copy must highlight 0% app fees");
assert.ok(rescue.whatsappId.includes("Anti-Mubazir"), "WhatsApp ID copy must be localized cleanly");

// 7. POS CSV Parser + Security Hardening (binary spoofing, size cap, CSV formula injection)
const parsedCustom = parsePosCsv(SAMPLE_CSV_TEMPLATE, "Corner Bakery Upload");
assert.strictEqual(parsedCustom.isCustom, true);
assert.strictEqual(parsedCustom.skus.length, 2);
assert.strictEqual(parsedCustom.rows.length, 20);
const customRes = runShopForecastAndBacktest(parsedCustom, { dow: 2, weatherId: "rain", eventId: "normal" });
assert.strictEqual(customRes.forecasts.length, 2);

assert.throws(() => parsePosCsv("%PDF-1.7\nfake binary"), /Binary file rejected/i);
assert.throws(() => parsePosCsv("PK\x03\x04fake zip"), /Binary file rejected/i);
assert.throws(() => parsePosCsv("MZ\x90\x00fake exe"), /Binary file rejected/i);
assert.throws(() => parsePosCsv("date,item,sold\n2026-12-01,A,10"), /at least a header row plus 5/i);
assert.throws(() => parsePosCsv("a".repeat(5 * 1024 * 1024 + 50)), /exceeds 5 MB/i);

// CSV formula injection neutralization
assert.strictEqual(csvSafeCell("=CMD|' /C calc'!A0"), `"'=CMD|' /C calc'!A0"`);
assert.strictEqual(csvSafeCell("+SUM(A1:A5)"), `"'+SUM(A1:A5)"`);
assert.strictEqual(csvSafeCell("@HYPERLINK(1)"), `"'@HYPERLINK(1)"`);
const exportedCsv = exportPrepSheetCsv(customRes);
assert.ok(exportedCsv.includes("Butter Croissant") && exportedCsv.includes("Takar Optimal Batch"));

// 8. Frontend security & CSP audit (when index.html & app.js exist)
const indexPath = path.join(root, "index.html");
const appPath = path.join(root, "app.js");
if (fs.existsSync(indexPath) && fs.existsSync(appPath)) {
  const html = fs.readFileSync(indexPath, "utf8");
  const appJs = fs.readFileSync(appPath, "utf8");
  assert.ok(html.includes("Content-Security-Policy"), "Strict CSP meta header required");
  assert.ok(html.includes("connect-src 'none'"), "Zero-network connect-src 'none' CSP required");
  assert.ok(!/\son(click|change|input|submit)=/i.test(html), "No inline HTML event handlers allowed");
  assert.ok(!/innerHTML\s*=/.test(appJs), "Zero raw innerHTML assignments allowed in app.js (use DOM textContent/createElement)");
  assert.ok(!/\beval\(|new Function\(/.test(appJs), "Zero eval/Function sinks allowed");
}

console.log("ALL TAKAR NEWSVENDOR ML, BACKTEST, MARGIN X-RAY, SURPLUS RESCUE & SECURITY TESTS PASSED 100%!");
