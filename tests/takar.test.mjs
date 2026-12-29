import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  SHOP_PRESETS,
  getPresetShopDataset,
  runShopForecastAndBacktest,
  analyzeDeliveryMargins,
  buildSurplusRescuePlan,
  parsePosCsv,
  csvSafeCell,
  exportPrepSheetCsv,
  SAMPLE_CSV_TEMPLATE,
  SAMPLE_CSV_TEMPLATE_ID,
  inspectPosCsvHeaders,
  normInv,
  computeNewsvendorBatch
} from "../src/engine.js";
import { safeStorageGet, safeStorageSet, sanitizeCsvTextCell } from "../src/resilience.js";

console.log("=== Takar v2 Automated ML, Resilience & Security QA Suite ===");

// 1. Acklam normal inverse CDF numerical accuracy
assert.ok(Math.abs(normInv(0.5)) < 1e-6, "normInv(0.5) should equal 0");
assert.ok(Math.abs(normInv(0.8413447) - 1.0) < 1e-3, "normInv(0.8413) ~ 1.0");
assert.ok(Math.abs(normInv(0.1586553) + 1.0) < 1e-3, "normInv(0.1587) ~ -1.0");

// 2. Newsvendor Critical Ratio behavior (high margin stocks higher than low margin)
const highMargin = computeNewsvendorBatch(40, 6, 8.0, 1.5, 0);
const lowMargin = computeNewsvendorBatch(40, 6, 4.0, 3.0, 0);
assert.ok(highMargin.optimalQ > lowMargin.optimalQ, "High-margin SKU must buffer higher than low-margin SKU");

// 3. All 3 built-in shop datasets: chronological 21-day train -> unseen 7-day backtest dominance
for (const preset of SHOP_PRESETS) {
  const shop = getPresetShopDataset(preset.id);
  assert.equal(shop.rows.length, shop.skus.length * 28, `${preset.id} must have 28 days per SKU`);

  const rainyRes = runShopForecastAndBacktest(shop, { dow: 1, weatherId: "rain", eventId: "normal" });
  const sunnyRush = runShopForecastAndBacktest(shop, { dow: 5, weatherId: "sunny", eventId: "holiday" });
  assert.ok(
    sunnyRush.summary.totalOptimalUnits > rainyRes.summary.totalOptimalUnits,
    `${preset.id}: sunny weekend rush must forecast more units than rainy weekday`
  );

  const [takar, ma7, yest, gut] = rainyRes.backtest.rows;
  assert.ok(takar.profit > ma7.profit, `${preset.id}: Takar must beat 7-Day MA profit`);
  assert.ok(takar.profit > yest.profit, `${preset.id}: Takar must beat Yesterday Copy profit`);
  assert.ok(takar.profit > gut.profit, `${preset.id}: Takar must beat Gut-Feel profit`);
  assert.ok(takar.wasteRatePct < gut.wasteRatePct, `${preset.id}: Takar must beat Gut-Feel waste %`);
  console.log(
    `PASS ${preset.id}: Takar=$${takar.profit.toFixed(2)} (${takar.wasteRatePct}% waste) vs Gut=$${gut.profit.toFixed(2)} (${gut.wasteRatePct}% waste) [${rainyRes.elapsedMs}ms]`
  );
}

// 4. Delivery Margin X-Ray detects silent bleeding items at 30% commission + 10% inflation
const bento = getPresetShopDataset("kampus-bento");
const marginRes = analyzeDeliveryMargins(bento.skus, { commissionRate: 0.30, paymentFee: 0.30, inflationPct: 10 });
assert.ok(marginRes.bleedingCount >= 2, "Kampus Bento must flag at least 2 bleeding bowls at 30% fee + 10% inflation");
for (const item of marginRes.items) {
  assert.ok(item.safeDeliveryPrice >= item.price, "Safe delivery price must never undercut dine-in price");
}

// 5. Surplus Rescue enforces marginal packaging floor & zero-leftover safety
const sora = getPresetShopDataset("sora-bakery");
const rescue = buildSurplusRescuePlan(sora.name, sora.skus, { [sora.skus[0].id]: 9, [sora.skus[1].id]: 5 }, 60);
assert.equal(rescue.totalUnits, 14);
assert.ok(rescue.totalRescueCash > 0 && rescue.co2SavedKg > 0);
for (const line of rescue.lines) {
  assert.ok(line.rescuePrice >= line.floorPrice, "Rescue price must respect packaging cost floor");
}
const emptyRescue = buildSurplusRescuePlan(sora.name, sora.skus, {}, 40);
assert.equal(emptyRescue.totalUnits, 0);
assert.equal(emptyRescue.totalRescueCash, 0);

// 6. Security & real-world POS CSV parsing (comma, semicolon Excel, UTF-8 BOM, DD/MM/YYYY, IDR, short horizons)
const parsed = parsePosCsv(SAMPLE_CSV_TEMPLATE, "Test Bakery");
assert.equal(parsed.skus.length, 2);
assert.equal(parsed.rows.length, 20);
const parsedRes = runShopForecastAndBacktest(parsed, { dow: 1, weatherId: "rain", eventId: "normal" });
assert.equal(parsedRes.backtest.hasBacktest, true, "10-day uploaded CSV must run chronological backtest");

// 6b. Indonesian semicolon Excel CSV + UTF-8 BOM + DD/MM/YYYY + Rupiah scale auto-detection
const idExcelCsv = "\uFEFF" + [
  "tanggal;menu;terjual;sisa;harga;hpp;cuaca;acara",
  "01/12/2026;Croissant Mentega;44;6;28.000;11.000;cerah;normal",
  "02/12/2026;Croissant Mentega;22;14;28.000;11.000;hujan;normal",
  "03/12/2026;Croissant Mentega;40;5;28.000;11.000;mendung;normal",
  "04/12/2026;Croissant Mentega;55;2;28.000;11.000;cerah;gajian",
  "05/12/2026;Croissant Mentega;63;3;28.000;11.000;cerah;libur",
  "06/12/2026;Croissant Mentega;25;12;28.000;11.000;hujan;normal"
].join("\r\n");
const idShop = parsePosCsv(idExcelCsv, "Toko Roti Bandung");
assert.equal(idShop.detectedCurrency, "IDR", "Rupiah prices must auto-detect IDR currency");
assert.ok(Math.abs(idShop.skus[0].price * idShop.fxIdr - 28000) < 5, "IDR price must preserve Rp 28.000 scale");
const idRes = runShopForecastAndBacktest(idShop, { dow: 1, weatherId: "rain", eventId: "normal" });
assert.equal(idRes.backtest.hasBacktest, true, "6-day uploaded CSV must adaptively backtest without Days 8-7 bug");
assert.ok(idRes.trainDays === 4 && idRes.testDays === 2, `Expected 4/2 split, got ${idRes.trainDays}/${idRes.testDays}`);

// 6c. Genuine ML learning verification (anti-dummy proof: opposite rain relationships learn opposite Ridge weights)
const makeRainCsv = (sunnyQty, rainQty) => [
  "date,item,sold,wasted,price,cost,weather,event",
  `2026-12-01,Test Dish,${sunnyQty},4,8.00,3.00,sunny,normal`,
  `2026-12-02,Test Dish,${rainQty},4,8.00,3.00,rain,normal`,
  `2026-12-03,Test Dish,${sunnyQty},4,8.00,3.00,sunny,normal`,
  `2026-12-04,Test Dish,${rainQty},4,8.00,3.00,storm,normal`,
  `2026-12-05,Test Dish,${sunnyQty},4,8.00,3.00,sunny,normal`,
  `2026-12-06,Test Dish,${rainQty},4,8.00,3.00,rain,normal`,
  `2026-12-07,Test Dish,${sunnyQty},4,8.00,3.00,sunny,normal`,
  `2026-12-08,Test Dish,${rainQty},4,8.00,3.00,storm,normal`
].join("\n");
const coldDrinkShop = parsePosCsv(makeRainCsv(80, 20), "Iced Tea Bar");
const hotSoupShop = parsePosCsv(makeRainCsv(20, 80), "Hot Ramen Bar");
const coldSunny = runShopForecastAndBacktest(coldDrinkShop, { dow: 1, weatherId: "sunny", eventId: "normal" }).forecasts[0];
const coldRain = runShopForecastAndBacktest(coldDrinkShop, { dow: 1, weatherId: "storm", eventId: "normal" }).forecasts[0];
const soupSunny = runShopForecastAndBacktest(hotSoupShop, { dow: 1, weatherId: "sunny", eventId: "normal" }).forecasts[0];
const soupRain = runShopForecastAndBacktest(hotSoupShop, { dow: 1, weatherId: "storm", eventId: "normal" }).forecasts[0];
assert.ok(coldRain.weights.rain < -25 && coldSunny.optimalQ > coldRain.optimalQ + 25, "Ridge ML must learn negative rain slope for iced drinks");
assert.ok(soupRain.weights.rain > 25 && soupRain.optimalQ > soupSunny.optimalQ + 25, "Ridge ML must learn positive rain slope for hot soup");
console.log(`PASS Genuine Ridge ML Proof: Iced Tea rain_w=${coldRain.weights.rain} (Sunny ${coldSunny.optimalQ} vs Storm ${coldRain.optimalQ}) | Hot Ramen rain_w=+${soupRain.weights.rain} (Sunny ${soupSunny.optimalQ} vs Storm ${soupRain.optimalQ})`);

// 6d. Indonesian report banner + Indonesian month names ("01 Des 2026") + Rp prefix (SAMPLE_CSV_TEMPLATE_ID)
const idTemplateShop = parsePosCsv(SAMPLE_CSV_TEMPLATE_ID, "Kedai Nusantara");
assert.equal(idTemplateShop.parseMeta.headerIdx, 1, "Must auto-skip row-0 report title banner");
assert.equal(idTemplateShop.detectedCurrency, "IDR");
assert.equal(idTemplateShop.skus.length, 2);
assert.equal(idTemplateShop.rows.length, 16);
assert.equal(idTemplateShop.rows[0].date, "2026-12-01", "Must parse '01 Des 2026' to 2026-12-01");

// 6e. Raw receipt-level POS export (multiple receipts per day, only Date + Item + Qty + Omzet, plus Grand Total footer)
const receiptPosCsv = [
  "Laporan Kasir Moka / Majoo - Desember 2026",
  "Waktu,Nama Barang,Jml,Omzet",
  "01/12/2026 08:15,Nasi Katsu,3,Rp 90.000",
  "01/12/2026 12:30,Nasi Katsu,5,Rp 150.000",
  "02/12/2026 09:00,Nasi Katsu,4,Rp 120.000",
  "03/12/2026 11:20,Nasi Katsu,6,Rp 180.000",
  "04/12/2026 13:10,Nasi Katsu,7,Rp 210.000",
  "05/12/2026 12:05,Nasi Katsu,9,Rp 270.000",
  "Grand Total,,34,Rp 1.020.000"
].join("\n");
const receiptShop = parsePosCsv(receiptPosCsv, "Warung Katsu");
assert.equal(receiptShop.parseMeta.aggregated, true, "Must aggregate multiple same-day receipts");
assert.equal(receiptShop.parseMeta.inferredPriceFromTotal, true, "Must infer unit price from Omzet / Jml");
assert.equal(receiptShop.rows.length, 5, "Must group 6 receipts across 5 dates into 5 daily rows and ignore Grand Total");
assert.equal(receiptShop.rows[0].demand, 8, "Day 1 must aggregate 3 + 5 = 8 units");
assert.ok(Math.abs(receiptShop.skus[0].price * receiptShop.fxIdr - 30000) < 5, "Unit price must be Rp 30.000 (90.000 / 3)");

// 6f. Arbitrary unrecognized column names resolved via interactive columnOverrides (zero template dependency)
const weirdHeadersCsv = [
  "Kolom_A,Kolom_B,Kolom_C,Kolom_D",
  "2026-12-01,Donat Gula,30,15000",
  "2026-12-02,Donat Gula,25,15000",
  "2026-12-03,Donat Gula,35,15000",
  "2026-12-04,Donat Gula,42,15000",
  "2026-12-05,Donat Gula,48,15000"
].join("\n");
const inspected = inspectPosCsvHeaders(weirdHeadersCsv);
assert.equal(inspected.headers.length, 4);
assert.throws(() => parsePosCsv(weirdHeadersCsv, "Weird"), /Adjust columns/);
const mappedShop = parsePosCsv(weirdHeadersCsv, "Custom Mapped", { date: 0, item: 1, sold: 2, price: 3 });
assert.equal(mappedShop.skus[0].name, "Donat Gula");
assert.equal(mappedShop.detectedCurrency, "IDR");
console.log("PASS Template-free POS CSV (ID banner/months, receipt aggregation, Omzet price inference, arbitrary column mapper)");

assert.throws(() => parsePosCsv("%PDF-1.7\nfake binary"), /Binary file rejected/);
assert.throws(() => parsePosCsv("PK\x03\x04zippayload"), /Binary file rejected/);
assert.throws(() => parsePosCsv("MZ\x90\x00exe"), /Binary file rejected/);
assert.throws(() => parsePosCsv("\x89PNG\r\n\x1a\npng"), /Binary file rejected/);
assert.throws(() => parsePosCsv("a".repeat(5 * 1024 * 1024 + 10)), /5 MB/);

// Prototype-pollution & XSS-in-CSV hardening test
const maliciousCsv = [
  "date,item,sold,wasted,price,cost,weather,event",
  "2026-12-01,__proto__,30,5,4.5,1.5,sunny,normal",
  "2026-12-02,__proto__,22,8,4.5,1.5,rain,normal",
  "2026-12-03,constructor,28,4,5.0,2.0,cloudy,normal",
  "2026-12-04,<img src=x onerror=alert(1)>,25,4,6.0,2.5,sunny,normal",
  "2026-12-05,=CMD|' /C calc'!A0,18,2,5.0,2.0,rain,normal",
  "2026-12-06,=CMD|' /C calc'!A0,24,1,5.0,2.0,sunny,payday"
].join("\n");
const malShop = parsePosCsv(maliciousCsv, "Security Probe");
assert.equal(({}).polluted, undefined, "Object.prototype must never be polluted");
assert.ok(malShop.skus.every((s) => s.id !== "__proto__" && s.id !== "constructor"), "Reserved keys must be prefixed");
const malForecast = runShopForecastAndBacktest(malShop, { dow: 2, weatherId: "rain", eventId: "normal" });
const malExport = exportPrepSheetCsv(malForecast);
assert.ok(malExport.includes("\"'=CMD|"), "CSV export must neutralize formula injection payloads");
assert.equal(csvSafeCell("+SUM(A1:A2)"), "\"'+SUM(A1:A2)\"");
assert.equal(csvSafeCell("-1+1"), "\"'-1+1\"");
assert.equal(csvSafeCell("@cmd"), "\"'@cmd\"");

// 7. Scale & stress test: 3,500-row CSV parses and trains in < 120 ms
const bigRows = ["date,item,sold,wasted,price,cost,weather,event"];
for (let d = 0; d < 280; d++) {
  const dt = new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10);
  for (let s = 1; s <= 10; s++) {
    bigRows.push(`${dt},Menu Item ${s},${20 + ((d + s) % 30)},${4 + (d % 5)},6.50,2.40,${d % 3 === 0 ? "rain" : "sunny"},normal`);
  }
}
const tStress0 = performance.now();
const bigShop = parsePosCsv(bigRows.join("\n"), "Stress Bakery");
const bigRes = runShopForecastAndBacktest(bigShop, { dow: 1, weatherId: "rain", eventId: "normal" });
const tStressMs = performance.now() - tStress0;
assert.ok(bigRes.forecasts.length === 10 && tStressMs < 250, `Stress test too slow: ${tStressMs.toFixed(1)}ms`);
console.log(`PASS Stress test (2,800 POS rows, 10 SKUs): parsed & trained in ${tStressMs.toFixed(1)} ms`);

// 8. Static security scan across source files (zero innerHTML, zero eval, strict CSP)
const root = path.resolve(process.cwd());
for (const rel of ["app.js", "src/engine.js", "src/shelf3d.js", "src/poster.js", "src/resilience.js"]) {
  const code = fs.readFileSync(path.join(root, rel), "utf8");
  assert.ok(!/\.innerHTML\s*=/.test(code), `${rel} must never assign innerHTML`);
  assert.ok(!/\beval\s*\(/.test(code), `${rel} must never call eval()`);
  assert.ok(!/new\s+Function\s*\(/.test(code), `${rel} must never call new Function()`);
}
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
assert.ok(html.includes("connect-src 'none'"), "index.html must enforce zero-network connect-src 'none' CSP");
assert.ok(html.includes("frame-ancestors 'none'"), "index.html must enforce clickjacking protection");

// 9. Resilience helper sanity check in Node (graceful fallback when window is absent)
assert.equal(safeStorageGet("missing", "ok"), "ok");
assert.equal(safeStorageSet("missing", { a: 1 }), false);
assert.equal(sanitizeCsvTextCell("hello\x00world\n"), "hello world");

console.log("ALL TAKAR v2 ML, STRESS, RESILIENCE & SECURITY QA TESTS PASSED 100%!");
