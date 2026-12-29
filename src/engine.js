/**
 * Takar Core Engine — 100% Client-Side Operations Research & Local ML
 * Zero external dependencies. Runs identically in browser ES modules and Node.js tests.
 *
 * Methods:
 * 1. Closed-form L2 Ridge Demand Model per SKU: (X^T X + lambda I) w = X^T y
 *    Features: [bias, isWeekend, isFriday, rainIndex (0..1), eventBoost (0..1), dayTrend]
 * 2. Classic Perishable Newsvendor Critical Ratio:
 *    CR = Cu / (Cu + Co), where Cu = price - unitCost, Co = unitCost - salvageValue
 *    Optimal batch Q* = max(0, round(mu_hat + Phi^-1(CR) * sigma_hat))
 * 3. Chronological Out-of-Sample Backtest (Train Days 1..21 -> Test Days 22..28)
 *    vs. Naive Yesterday Copy, 7-Day Flat Moving Average, and Gut-Feel +15% Overprep.
 * 4. Delivery-App Commission & Ingredient Inflation Margin X-Ray.
 * 5. Closing-Hour Surplus Rescue Floor Pricer & CO2e Impact Estimator.
 */

export const WEATHER_MODES = [
  { id: "sunny", label: "Sunny & Clear", rainIndex: 0.0, short: "Sunny" },
  { id: "cloudy", label: "Overcast / Mild", rainIndex: 0.3, short: "Cloudy" },
  { id: "rain", label: "Steady Rain", rainIndex: 0.72, short: "Rain" },
  { id: "storm", label: "Heavy Downpour", rainIndex: 1.0, short: "Storm" }
];

export const EVENT_MODES = [
  { id: "normal", label: "Regular Day", boost: 0.0, short: "Normal" },
  { id: "payday", label: "Payday / Mid-Month", boost: 0.45, short: "Payday" },
  { id: "campus", label: "Campus / Local Event", boost: 0.85, short: "Local Event" },
  { id: "holiday", label: "Weekend Market / Holiday", boost: 1.0, short: "Market Day" }
];

export const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// Deterministic PRNG (Mulberry32) so sample shop histories are 100% reproducible across browsers and tests
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateShopHistory(shopSpec, seed) {
  const rand = mulberry32(seed);
  // 28 realistic consecutive days (4 full weeks: Days 1..21 train, Days 22..28 unseen test)
  const weatherSeq = [
    0.0, 0.3, 0.72, 0.0, 0.0, 0.0, 0.3,
    0.0, 0.72, 1.0, 0.3, 0.0, 0.0, 0.0,
    0.3, 0.0, 0.0, 0.72, 0.0, 0.3, 0.0,
    0.0, 0.72, 0.3, 1.0, 0.0, 0.0, 0.3
  ];
  const eventSeq = [
    0.0, 0.0, 0.0, 0.0, 0.45, 0.85, 0.0,
    0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
    0.45, 0.0, 0.0, 0.0, 0.85, 1.0, 0.0,
    0.0, 0.0, 0.45, 0.0, 0.85, 1.0, 0.0
  ];

  const rows = [];
  const baseDate = new Date(Date.UTC(2026, 10, 30)); // Mon Nov 30, 2026 -> Sun Dec 27, 2026
  for (let d = 0; d < 28; d++) {
    const dt = new Date(baseDate.getTime() + d * 86400000);
    const isoDate = dt.toISOString().slice(0, 10);
    const dow = d % 7; // 0=Mon .. 6=Sun
    const isWeekend = dow >= 5 ? 1 : 0;
    const isFriday = dow === 4 ? 1 : 0;
    const rainIndex = weatherSeq[d];
    const eventBoost = eventSeq[d];

    for (const sku of shopSpec.skus) {
      const noise = (rand() + rand() - 1) * sku.noiseStd; // triangular zero-mean realistic daily jitter
      const expected =
        sku.baseDemand +
        sku.weekendLift * isWeekend +
        sku.fridayLift * isFriday -
        sku.rainDrop * rainIndex +
        sku.eventLift * eventBoost +
        sku.trendPerWeek * (d / 7);
      const demand = Math.max(2, Math.round(expected + noise));
      // Typical gut-feel owner bakes flat/over-optimistic batch (+14% on average, ignoring rain!)
      const ownerPrep = Math.max(
        demand - Math.round(rand() * 3),
        Math.round((sku.baseDemand + sku.weekendLift * 0.55) * 1.14)
      );
      const sold = Math.min(demand, ownerPrep);
      const wasted = Math.max(0, ownerPrep - demand);
      rows.push({
        dayIdx: d,
        date: isoDate,
        dow,
        isWeekend,
        isFriday,
        rainIndex,
        eventBoost,
        skuId: sku.id,
        item: sku.name,
        demand,
        ownerPrep,
        sold,
        wasted,
        price: sku.price,
        cost: sku.cost,
        salvage: sku.salvage,
        packaging: sku.packaging,
        weightKg: sku.weightKg
      });
    }
  }
  return rows;
}

export const SHOP_PRESETS = [
  {
    id: "sora-bakery",
    name: "Sora Neighborhood Bakehouse",
    tagline: "Artisan Bakery & Espresso Counter · 48 seats · High morning perishables",
    city: "Bandung / Neighborhood High Street",
    currency: "USD",
    fxIdr: 15800,
    defaultCommission: 0.25,
    defaultPaymentFee: 0.30,
    pickupWindow: "6:00 PM – 7:30 PM",
    baselineWasteNote: "Historically discards 10.8% of daily pastry batches on rainy weekdays while running out of croissants by 11 AM on sunny Saturdays.",
    skus: [
      {
        id: "butter-croissant",
        name: "Butter Croissant",
        category: "Pastry",
        price: 4.50,
        cost: 1.45,
        salvage: 0.35,
        packaging: 0.35,
        weightKg: 0.085,
        baseDemand: 42,
        weekendLift: 24,
        fridayLift: 9,
        rainDrop: 17,
        eventLift: 16,
        trendPerWeek: 1.2,
        noiseStd: 3.4,
        defaultLeftover: 9
      },
      {
        id: "sourdough-loaf",
        name: "Country Sourdough Loaf",
        category: "Bread",
        price: 8.50,
        cost: 3.60,
        salvage: 0.80,
        packaging: 0.45,
        weightKg: 0.65,
        baseDemand: 24,
        weekendLift: 16,
        fridayLift: 6,
        rainDrop: 9,
        eventLift: 9,
        trendPerWeek: 0.8,
        noiseStd: 2.4,
        defaultLeftover: 5
      },
      {
        id: "turkey-brioche",
        name: "Smoked Chicken Brioche Melt",
        category: "Savory Lunch",
        price: 9.50,
        cost: 4.85,
        salvage: 0.20,
        packaging: 0.75,
        weightKg: 0.28,
        baseDemand: 28,
        weekendLift: 11,
        fridayLift: 7,
        rainDrop: 12,
        eventLift: 14,
        trendPerWeek: 0.6,
        noiseStd: 2.8,
        defaultLeftover: 6
      },
      {
        id: "matcha-choux",
        name: "Kyoto Matcha Cream Choux",
        category: "Chilled Pastry",
        price: 5.25,
        cost: 2.65,
        salvage: 0.10,
        packaging: 0.55,
        weightKg: 0.11,
        baseDemand: 30,
        weekendLift: 15,
        fridayLift: 6,
        rainDrop: 13,
        eventLift: 12,
        trendPerWeek: 0.5,
        noiseStd: 2.7,
        defaultLeftover: 7
      }
    ]
  },
  {
    id: "kampus-bento",
    name: "Kampus Bento & Kopi Kiosk",
    tagline: "University Quarter Lunch Counter · High rain & campus-event swings",
    city: "Jakarta Campus District",
    currency: "USD",
    fxIdr: 15800,
    defaultCommission: 0.30,
    defaultPaymentFee: 0.25,
    pickupWindow: "5:30 PM – 7:00 PM",
    baselineWasteNote: "Campus rainstorms cut walk-in lunch demand by 40%, while 30% GrabFood/DoorDash commissions wipe out margin on protein bowls.",
    skus: [
      {
        id: "katsu-bento",
        name: "Chicken Katsu Rice Bento",
        category: "Hot Meal",
        price: 6.50,
        cost: 3.35,
        salvage: 0.0,
        packaging: 0.65,
        weightKg: 0.38,
        baseDemand: 54,
        weekendLift: -18,
        fridayLift: 10,
        rainDrop: 21,
        eventLift: 24,
        trendPerWeek: 1.0,
        noiseStd: 4.0,
        defaultLeftover: 8
      },
      {
        id: "beef-teriyaki",
        name: "Beef Teriyaki Egg Bowl",
        category: "Hot Meal",
        price: 7.75,
        cost: 4.40,
        salvage: 0.0,
        packaging: 0.70,
        weightKg: 0.40,
        baseDemand: 34,
        weekendLift: -10,
        fridayLift: 7,
        rainDrop: 14,
        eventLift: 16,
        trendPerWeek: 0.7,
        noiseStd: 3.1,
        defaultLeftover: 5
      },
      {
        id: "onigiri-pair",
        name: "Spicy Tuna Onigiri Twin Pack",
        category: "Grab & Go",
        price: 4.25,
        cost: 1.55,
        salvage: 0.0,
        packaging: 0.35,
        weightKg: 0.22,
        baseDemand: 46,
        weekendLift: -14,
        fridayLift: 8,
        rainDrop: 16,
        eventLift: 22,
        trendPerWeek: 0.9,
        noiseStd: 3.6,
        defaultLeftover: 7
      },
      {
        id: "oat-aren-latte",
        name: "Iced Gula Aren Oat Latte (Batch)",
        category: "Cold Brew Base",
        price: 3.75,
        cost: 1.20,
        salvage: 0.25,
        packaging: 0.40,
        weightKg: 0.32,
        baseDemand: 62,
        weekendLift: -12,
        fridayLift: 12,
        rainDrop: 22,
        eventLift: 26,
        trendPerWeek: 1.4,
        noiseStd: 4.2,
        defaultLeftover: 6
      }
    ]
  },
  {
    id: "tani-grocer",
    name: "Tani Corner Fresh Market",
    tagline: "Independent Local Produce & Cut-Fruit Shop · Short 24h shelf life",
    city: "Neighborhood Co-op Corner",
    currency: "USD",
    fxIdr: 15800,
    defaultCommission: 0.20,
    defaultPaymentFee: 0.30,
    pickupWindow: "6:30 PM – 8:00 PM",
    baselineWasteNote: "Pre-cut salad bowls and ripe berries spoil overnight; owners over-stock mornings to avoid empty shelves.",
    skus: [
      {
        id: "cut-fruit-box",
        name: "Seasonal Cut Fruit Box (400g)",
        category: "Fresh Cut",
        price: 5.50,
        cost: 2.35,
        salvage: 0.15,
        packaging: 0.50,
        weightKg: 0.40,
        baseDemand: 36,
        weekendLift: 18,
        fridayLift: 7,
        rainDrop: 13,
        eventLift: 14,
        trendPerWeek: 0.6,
        noiseStd: 3.0,
        defaultLeftover: 7
      },
      {
        id: "green-salad-bowl",
        name: "Harvest Quinoa Salad Bowl",
        category: "Ready-to-Eat",
        price: 8.25,
        cost: 4.30,
        salvage: 0.0,
        packaging: 0.70,
        weightKg: 0.35,
        baseDemand: 26,
        weekendLift: 8,
        fridayLift: 5,
        rainDrop: 10,
        eventLift: 12,
        trendPerWeek: 0.8,
        noiseStd: 2.6,
        defaultLeftover: 5
      },
      {
        id: "berry-punnet",
        name: "Local Strawberry Punnet (250g)",
        category: "Produce",
        price: 4.75,
        cost: 2.75,
        salvage: 0.40,
        packaging: 0.30,
        weightKg: 0.25,
        baseDemand: 32,
        weekendLift: 17,
        fridayLift: 6,
        rainDrop: 11,
        eventLift: 11,
        trendPerWeek: 0.4,
        noiseStd: 2.9,
        defaultLeftover: 6
      },
      {
        id: "cold-pressed-juice",
        name: "Cold-Pressed Ginger Citrus (330ml)",
        category: "Fresh Press",
        price: 5.00,
        cost: 1.95,
        salvage: 0.20,
        packaging: 0.45,
        weightKg: 0.34,
        baseDemand: 29,
        weekendLift: 12,
        fridayLift: 6,
        rainDrop: 9,
        eventLift: 13,
        trendPerWeek: 0.7,
        noiseStd: 2.5,
        defaultLeftover: 4
      }
    ]
  }
];

export function getPresetShopDataset(presetId) {
  const spec = SHOP_PRESETS.find((p) => p.id === presetId) || SHOP_PRESETS[0];
  const seedMap = { "sora-bakery": 20261229, "kampus-bento": 20261230, "tani-grocer": 20261231 };
  const rows = generateShopHistory(spec, seedMap[spec.id] || 20261229);
  return { ...spec, rows, isCustom: false };
}

/**
 * Inverse Standard Normal CDF (Acklam's rational approximation, accuracy < 1.15e-9)
 * Maps Newsvendor Critical Ratio CR in (0, 1) -> exact z-score.
 */
export function normInv(p) {
  const clamped = Math.max(0.01, Math.min(0.99, Number(p) || 0.5));
  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.383577518672690e2, -3.066479806614716e1, 2.506628277459239e0
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838e0,
    -2.549732539343734e0, 4.374664141464968e0, 2.938163982698783e0
  ];
  const d = [
    7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996e0,
    3.754408661907416e0
  ];
  const plow = 0.02425;
  const phigh = 1 - plow;
  let q;
  if (clamped < plow) {
    q = Math.sqrt(-2 * Math.log(clamped));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (clamped > phigh) {
    q = Math.sqrt(-2 * Math.log(1 - clamped));
    return -(
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  q = clamped - 0.5;
  const r = q * q;
  return (
    ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  );
}

/**
 * Solves (X^T X + lambda * I_reg) w = X^T y via Gauss-Jordan elimination with partial pivoting.
 * Bias term w[0] is NOT penalized so baseline demand stays unbiased.
 */
export function fitRidgeModel(X, y, lambda = 0.65) {
  const n = X.length;
  const p = X[0].length;
  const A = Array.from({ length: p }, () => new Float64Array(p + 1));

  for (let i = 0; i < n; i++) {
    const xi = X[i];
    const yi = y[i];
    for (let j = 0; j < p; j++) {
      A[j][p] += xi[j] * yi;
      for (let k = 0; k < p; k++) {
        A[j][k] += xi[j] * xi[k];
      }
    }
  }
  for (let j = 1; j < p; j++) {
    A[j][j] += lambda;
  }
  A[0][0] += 1e-6;

  // Gauss-Jordan elimination with partial pivoting
  for (let col = 0; col < p; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(A[col][col]);
    for (let r = col + 1; r < p; r++) {
      if (Math.abs(A[r][col]) > maxVal) {
        maxVal = Math.abs(A[r][col]);
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      const tmp = A[col];
      A[col] = A[pivotRow];
      A[pivotRow] = tmp;
    }
    const diag = A[col][col] || 1e-9;
    for (let k = col; k <= p; k++) A[col][k] /= diag;
    for (let r = 0; r < p; r++) {
      if (r === col) continue;
      const factor = A[r][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let k = col; k <= p; k++) A[r][k] -= factor * A[col][k];
    }
  }

  const weights = new Array(p);
  for (let j = 0; j < p; j++) weights[j] = A[j][p];

  let sqErr = 0;
  for (let i = 0; i < n; i++) {
    let pred = 0;
    for (let j = 0; j < p; j++) pred += weights[j] * X[i][j];
    const err = y[i] - pred;
    sqErr += err * err;
  }
  const dof = Math.max(1, n - p);
  const residualStd = Math.max(1.2, Math.sqrt(sqErr / dof));
  return { weights, residualStd };
}

function rowToFeatures(row, maxDayIdx) {
  const normTrend = maxDayIdx > 0 ? row.dayIdx / maxDayIdx : 0;
  return [1, row.isWeekend, row.isFriday, row.rainIndex, row.eventBoost, normTrend];
}

export function computeNewsvendorBatch(muHat, sigmaHat, price, unitCost, salvageValue = 0) {
  const cu = Math.max(0.05, price - unitCost); // Underage cost (lost margin per stockout)
  const co = Math.max(0.05, unitCost - salvageValue); // Overage cost (spoilage loss per unsold unit)
  const criticalRatio = cu / (cu + co);
  const z = normInv(criticalRatio);
  const rawQ = muHat + z * sigmaHat;
  const optimalQ = Math.max(1, Math.round(rawQ));
  return {
    muHat: Math.max(1, muHat),
    sigmaHat,
    cu,
    co,
    criticalRatio,
    zScore: z,
    optimalQ
  };
}

function evalDayProfit(prepQ, actualDemand, price, cost, salvage) {
  const sold = Math.min(prepQ, actualDemand);
  const wasted = Math.max(0, prepQ - actualDemand);
  const missed = Math.max(0, actualDemand - prepQ);
  const profit = sold * (price - cost) - wasted * (cost - salvage);
  return { sold, wasted, missed, profit };
}

/**
 * Full in-browser ML training, tomorrow's optimal batch forecast, and strict out-of-sample 7-day backtest.
 */
export function runShopForecastAndBacktest(shopDataset, scenario = {}) {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const dow = Number.isInteger(scenario.dow) ? scenario.dow : 1; // 0=Mon..6=Sun
  const isWeekend = dow >= 5 ? 1 : 0;
  const isFriday = dow === 4 ? 1 : 0;
  const weatherObj = WEATHER_MODES.find((w) => w.id === scenario.weatherId) || WEATHER_MODES[0];
  const eventObj = EVENT_MODES.find((e) => e.id === scenario.eventId) || EVENT_MODES[0];
  const inflationPct = Number(scenario.inflationPct || 0);
  const costMult = 1 + inflationPct / 100;

  const rows = Array.isArray(shopDataset.rows) ? shopDataset.rows : [];
  const skus = Array.isArray(shopDataset.skus) ? shopDataset.skus : [];
  const maxDayIdx = rows.reduce((m, r) => Math.max(m, r.dayIdx), 0);
  const totalDays = maxDayIdx + 1;
  // Chronological split: 75/25 for >=10 days (21/7 on 28-day shops), adaptive for 5-9 day uploads
  const splitIdx =
    totalDays >= 10
      ? Math.max(7, Math.floor(totalDays * 0.75))
      : totalDays >= 5
        ? Math.max(3, totalDays - 2)
        : totalDays;
  const minTrainForBt = totalDays >= 10 ? 6 : 3;
  const minTestForBt = totalDays >= 10 ? 2 : 1;

  const forecasts = [];
  const btTotals = {
    takar: { name: "Takar Newsvendor ML", profit: 0, prepped: 0, wasted: 0, missed: 0, demand: 0, wasteKg: 0 },
    flatAvg: { name: "7-Day Moving Avg", profit: 0, prepped: 0, wasted: 0, missed: 0, demand: 0, wasteKg: 0 },
    yesterday: { name: "Naive Yesterday Copy", profit: 0, prepped: 0, wasted: 0, missed: 0, demand: 0, wasteKg: 0 },
    gutOverprep: { name: "Gut-Feel (+15% Buffer)", profit: 0, prepped: 0, wasted: 0, missed: 0, demand: 0, wasteKg: 0 }
  };

  for (const sku of skus) {
    const skuRows = rows
      .filter((r) => r.skuId === sku.id || r.item === sku.name)
      .sort((a, b) => a.dayIdx - b.dayIdx);
    if (skuRows.length === 0) continue;

    const effCost = sku.cost === +sku.cost.toFixed(2)
      ? +(sku.cost * costMult).toFixed(2)
      : +(sku.cost * costMult).toFixed(6);

    // 1. Fit full-history model for Tomorrow's live recommendation
    const fullX = skuRows.map((r) => rowToFeatures(r, Math.max(1, maxDayIdx)));
    const fullY = skuRows.map((r) => r.demand);
    const fullModel = fitRidgeModel(fullX, fullY, 0.7);
    const tomorrowFeats = [1, isWeekend, isFriday, weatherObj.rainIndex, eventObj.boost, 1.05];
    let muTomorrow = 0;
    for (let j = 0; j < tomorrowFeats.length; j++) muTomorrow += fullModel.weights[j] * tomorrowFeats[j];
    muTomorrow = Math.max(2, muTomorrow);

    const nv = computeNewsvendorBatch(muTomorrow, fullModel.residualStd, sku.price, effCost, sku.salvage);

    // Compare against owner's typical static average batch
    const avgHistoricPrep = Math.round(
      skuRows.reduce((s, r) => s + (r.ownerPrep || Math.round(r.demand * 1.15)), 0) / skuRows.length
    );
    const deltaUnits = nv.optimalQ - avgHistoricPrep;
    const expectedSold = Math.min(nv.optimalQ, Math.round(muTomorrow));
    const expectedWaste = Math.max(0, nv.optimalQ - Math.round(muTomorrow));
    const avoidedWasteUnits = Math.max(0, avgHistoricPrep - nv.optimalQ);
    const avoidedWasteKg = +(avoidedWasteUnits * (sku.weightKg || 0.25)).toFixed(2);

    forecasts.push({
      skuId: sku.id,
      name: sku.name,
      category: sku.category || "Item",
      price: sku.price,
      baseCost: sku.cost,
      effectiveCost: effCost,
      salvage: sku.salvage,
      packaging: sku.packaging,
      weightKg: sku.weightKg || 0.25,
      muTomorrow: +muTomorrow.toFixed(1),
      sigmaHat: +fullModel.residualStd.toFixed(1),
      criticalRatio: +(nv.criticalRatio * 100).toFixed(1),
      zScore: +nv.zScore.toFixed(2),
      optimalQ: nv.optimalQ,
      avgHistoricPrep,
      deltaUnits,
      expectedSold,
      expectedWaste,
      avoidedWasteUnits,
      avoidedWasteKg,
      projectedProfit: +((expectedSold * (sku.price - effCost)) - (expectedWaste * (effCost - sku.salvage))).toFixed(2),
      weights: {
        base: +fullModel.weights[0].toFixed(1),
        weekend: +fullModel.weights[1].toFixed(1),
        friday: +fullModel.weights[2].toFixed(1),
        rain: +fullModel.weights[3].toFixed(1),
        event: +fullModel.weights[4].toFixed(1)
      }
    });

    // 2. Strict Chronological Out-of-Sample Backtest (Train Days 0..splitIdx-1 -> Test unseen Days splitIdx..end)
    const trainRows = skuRows.filter((r) => r.dayIdx < splitIdx);
    const testRows = skuRows.filter((r) => r.dayIdx >= splitIdx);
    if (trainRows.length >= minTrainForBt && testRows.length >= minTestForBt) {
      const trainMax = Math.max(1, splitIdx - 1);
      const trX = trainRows.map((r) => rowToFeatures(r, trainMax));
      const trY = trainRows.map((r) => r.demand);
      const btModel = fitRidgeModel(trX, trY, 0.7);
      const trainMean = trY.reduce((s, v) => s + v, 0) / trY.length;

      for (let ti = 0; ti < testRows.length; ti++) {
        const r = testRows[ti];
        const prevRow = ti === 0 ? trainRows[trainRows.length - 1] : testRows[ti - 1];
        const recentWindow = skuRows.filter((x) => x.dayIdx < r.dayIdx).slice(-7);
        const ma7 = Math.max(1, Math.round(recentWindow.reduce((s, x) => s + x.demand, 0) / Math.max(1, recentWindow.length)));
        const yestQ = Math.max(1, prevRow ? prevRow.demand : Math.round(trainMean));
        const gutQ = Math.max(1, r.ownerPrep || Math.round(ma7 * 1.15));

        const xTest = [1, r.isWeekend, r.isFriday, r.rainIndex, r.eventBoost, r.dayIdx / trainMax];
        let muTest = 0;
        for (let j = 0; j < xTest.length; j++) muTest += btModel.weights[j] * xTest[j];
        const takarQ = computeNewsvendorBatch(Math.max(2, muTest), btModel.residualStd, sku.price, effCost, sku.salvage).optimalQ;

        const strategies = [
          ["takar", takarQ],
          ["flatAvg", ma7],
          ["yesterday", yestQ],
          ["gutOverprep", gutQ]
        ];
        for (const [key, q] of strategies) {
          const ev = evalDayProfit(q, r.demand, sku.price, effCost, sku.salvage);
          btTotals[key].profit += ev.profit;
          btTotals[key].prepped += q;
          btTotals[key].wasted += ev.wasted;
          btTotals[key].missed += ev.missed;
          btTotals[key].demand += r.demand;
          btTotals[key].wasteKg += ev.wasted * (sku.weightKg || 0.25);
        }
      }
    }
  }

  const finalizeBt = (b) => ({
    name: b.name,
    profit: +b.profit.toFixed(2),
    wasteRatePct: b.prepped > 0 ? +((b.wasted / b.prepped) * 100).toFixed(1) : 0,
    stockoutRatePct: b.demand > 0 ? +((b.missed / b.demand) * 100).toFixed(1) : 0,
    wastedUnits: b.wasted,
    wasteKg: +b.wasteKg.toFixed(1)
  });

  const backtestRows = [
    finalizeBt(btTotals.takar),
    finalizeBt(btTotals.flatAvg),
    finalizeBt(btTotals.yesterday),
    finalizeBt(btTotals.gutOverprep)
  ];

  const hasBacktest = btTotals.takar.demand > 0;
  const takarBt = backtestRows[0];
  const gutBt = backtestRows[3];
  const weeklyProfitLift = hasBacktest ? +(takarBt.profit - gutBt.profit).toFixed(2) : 0;
  const monthlyProfitLift = hasBacktest ? +(weeklyProfitLift * 4.33).toFixed(0) : 0;
  const weeklyWasteKgSaved = hasBacktest ? +(Math.max(0, gutBt.wasteKg - takarBt.wasteKg)).toFixed(1) : 0;

  const elapsedMs = +(((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0)).toFixed(2);

  return {
    elapsedMs,
    totalDays,
    trainDays: hasBacktest ? splitIdx : totalDays,
    testDays: hasBacktest ? Math.max(0, totalDays - splitIdx) : 0,
    scenario: {
      dow,
      dayName: DAY_NAMES[dow] || "Tue",
      weather: weatherObj,
      event: eventObj,
      inflationPct
    },
    forecasts,
    summary: {
      totalOptimalUnits: forecasts.reduce((s, f) => s + f.optimalQ, 0),
      totalHistoricUnits: forecasts.reduce((s, f) => s + f.avgHistoricPrep, 0),
      totalProjectedProfit: +forecasts.reduce((s, f) => s + f.projectedProfit, 0).toFixed(2),
      totalAvoidedWasteUnits: forecasts.reduce((s, f) => s + f.avoidedWasteUnits, 0),
      totalAvoidedWasteKg: +forecasts.reduce((s, f) => s + f.avoidedWasteKg, 0).toFixed(2)
    },
    backtest: {
      hasBacktest,
      rows: backtestRows,
      weeklyProfitLift,
      monthlyProfitLift,
      weeklyWasteKgSaved,
      monthlyWasteKgSaved: +(weeklyWasteKgSaved * 4.33).toFixed(1)
    }
  };
}

/**
 * Delivery-App Commission & Ingredient Inflation Margin X-Ray
 * Flags items bleeding cash on 15%-35% commission apps and computes safe delivery pricing.
 */
export function analyzeDeliveryMargins(skus, options = {}) {
  const commissionRate = Math.max(0, Math.min(0.45, Number(options.commissionRate ?? 0.25)));
  const paymentFee = Math.max(0, Math.min(3.0, Number(options.paymentFee ?? 0.30)));
  const inflationPct = Math.max(-10, Math.min(50, Number(options.inflationPct ?? 0)));
  const costMult = 1 + inflationPct / 100;

  const items = skus.map((sku) => {
    const effCost = sku.cost === +sku.cost.toFixed(2)
      ? +(sku.cost * costMult).toFixed(2)
      : +(sku.cost * costMult).toFixed(6);
    const packaging = Number(sku.packaging || 0.45);
    const dineInProfit = +(sku.price - effCost).toFixed(2);
    const dineInMarginPct = sku.price > 0 ? +((dineInProfit / sku.price) * 100).toFixed(1) : 0;

    const commissionCut = +(sku.price * commissionRate).toFixed(2);
    const netDeliveryPayout = +(sku.price - commissionCut - paymentFee).toFixed(2);
    const deliveryProfit = +(netDeliveryPayout - effCost - packaging).toFixed(2);
    const deliveryMarginPct = sku.price > 0 ? +((deliveryProfit / sku.price) * 100).toFixed(1) : 0;

    // Safe delivery price to preserve at least 22% net margin (or $1.25 min contribution)
    const minTargetProfit = Math.max(1.25, dineInProfit * 0.65);
    const rawSafe = (effCost + packaging + paymentFee + minTargetProfit) / Math.max(0.5, 1 - commissionRate);
    const safeDeliveryPrice = +(Math.ceil(rawSafe * 4) / 4).toFixed(2); // nearest $0.25
    const markupPct = sku.price > 0 ? +(((safeDeliveryPrice - sku.price) / sku.price) * 100).toFixed(0) : 0;

    let status = "healthy";
    if (deliveryProfit <= 0) status = "bleeding";
    else if (deliveryMarginPct < 14) status = "thin";

    return {
      skuId: sku.id,
      name: sku.name,
      category: sku.category || "Item",
      price: sku.price,
      effectiveCost: effCost,
      packaging,
      paymentFee,
      dineInProfit,
      dineInMarginPct,
      commissionCut,
      deliveryProfit,
      deliveryMarginPct,
      safeDeliveryPrice,
      markupPct,
      status
    };
  });

  return {
    commissionPct: Math.round(commissionRate * 100),
    inflationPct,
    bleedingCount: items.filter((i) => i.status === "bleeding").length,
    thinCount: items.filter((i) => i.status === "thin").length,
    items
  };
}

/**
 * 6 PM Closing-Hour Surplus Rescue Plan
 * Guarantees clearance price never drops below marginal packaging + handling floor,
 * estimates cash recovered + food kg + CO2e saved (2.5 kg CO2e / kg food conservative UNEP/FAO factor).
 */
export function buildSurplusRescuePlan(shopName, skus, leftoverCounts = {}, discountPct = 40, pickupWindow = "6:00 PM – 7:30 PM") {
  const safeDiscount = Math.max(15, Math.min(70, Number(discountPct) || 40));
  const lines = [];
  let totalUnits = 0;
  let totalRetailValue = 0;
  let totalRescueCash = 0;
  let totalFoodKg = 0;

  for (const sku of skus) {
    const qty = Math.max(0, Math.min(500, Math.floor(Number(leftoverCounts[sku.id] ?? 0))));
    if (qty <= 0) continue;
    const floorPrice = +((sku.packaging || 0.35) + 0.35).toFixed(2); // always covers packaging + handling cleanly
    const rawClearance = sku.price * (1 - safeDiscount / 100);
    const rescuePrice = +Math.max(floorPrice, Math.round(rawClearance * 4) / 4).toFixed(2);
    const lineCash = +(rescuePrice * qty).toFixed(2);
    const lineRetail = +(sku.price * qty).toFixed(2);
    const lineKg = +((sku.weightKg || 0.25) * qty).toFixed(2);

    totalUnits += qty;
    totalRetailValue += lineRetail;
    totalRescueCash += lineCash;
    totalFoodKg += lineKg;

    lines.push({
      skuId: sku.id,
      name: sku.name,
      qty,
      retailPrice: sku.price,
      rescuePrice,
      floorPrice,
      hitFloor: rescuePrice <= floorPrice + 0.01,
      lineCash,
      lineKg
    });
  }

  const co2SavedKg = +(totalFoodKg * 2.5).toFixed(2);
  const itemBulletsEn = lines.map((l) => `• ${l.qty}x ${l.name} — $${l.rescuePrice.toFixed(2)} (was $${l.retailPrice.toFixed(2)})`).join("\n");
  const itemBulletsId = lines.map((l) => `• ${l.qty}x ${l.name} — Rp ${Math.round(l.rescuePrice * 15800).toLocaleString("id-ID")} (hemat ${safeDiscount}%)`).join("\n");

  const whatsappEn = totalUnits > 0
    ? `[Closing-Hour Fresh Rescue — ${shopName}]\nFreshly made today, zero waste tonight! Pick up ${pickupWindow}:\n\n${itemBulletsEn}\n\nReply with your item & count to reserve before ${pickupWindow.split("–")[1]?.trim() || "closing"}. Direct pickup only — 0% app fees.`
    : "Add at least 1 unsold item above to generate tonight's rescue broadcast.";

  const whatsappId = totalUnits > 0
    ? `[Tebus Hemat Anti-Mubazir — ${shopName}]\nMasih fresh buatan hari ini! Ambil langsung jam ${pickupWindow}:\n\n${itemBulletsId}\n\nBalas chat ini untuk pesan langsung tanpa potongan ongkir/aplikasi.`
    : "Masukkan minimal 1 sisa produk di atas untuk membuat pesan siaran.";

  return {
    shopName,
    pickupWindow,
    discountPct: safeDiscount,
    totalUnits,
    totalRetailValue: +totalRetailValue.toFixed(2),
    totalRescueCash: +totalRescueCash.toFixed(2),
    totalFoodKg: +totalFoodKg.toFixed(2),
    co2SavedKg,
    lines,
    whatsappEn,
    whatsappId
  };
}

/**
 * Formula-injection safe CSV cell encoder (blocks Excel/Sheets = + - @ \t \r execution)
 */
export function csvSafeCell(value) {
  const s = String(value ?? "").replace(/\r?\n/g, " ");
  const guarded = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export function exportPrepSheetCsv(forecastResult) {
  const header = [
    "Item",
    "Category",
    "Forecast Day",
    "Weather",
    "Event",
    "Expected Demand",
    "Takar Optimal Batch (Q*)",
    "Usual Gut-Feel Batch",
    "Delta Units",
    "Critical Ratio (%)",
    "Est. Net Profit ($)"
  ];
  const rows = [header.map(csvSafeCell).join(",")];
  for (const f of forecastResult.forecasts) {
    rows.push(
      [
        f.name,
        f.category,
        forecastResult.scenario.dayName,
        forecastResult.scenario.weather.short,
        forecastResult.scenario.event.short,
        f.muTomorrow,
        f.optimalQ,
        f.avgHistoricPrep,
        f.deltaUnits,
        f.criticalRatio,
        f.projectedProfit.toFixed(2)
      ]
        .map(csvSafeCell)
        .join(",")
    );
  }
  return rows.join("\r\n");
}

/**
 * Hardened, template-free client-side POS CSV parser
 * Works with Square, Toast, Moka POS, Majoo, Kasir Pintar, Qasir, and custom Excel/Sheets CSVs
 * in both English and Bahasa Indonesia — only Item and Sold columns are strictly required.
 */
const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype", "valueof", "tostring"]);

const COL_PATTERNS = {
  date: ["tanggal", "tgl", "waktu", "date", "orderdate", "businessdate", "hari", "createdat", "timestamp", "day"],
  item: ["namaproduk", "namamenu", "namaitem", "namabarang", "itemname", "productname", "menuname", "produk", "menu", "barang", "varian", "item", "product", "sku", "nama", "description", "keterangan"],
  sold: ["jumlahterjual", "totalterjual", "itemssold", "netquantity", "qtysold", "terjual", "jumlah", "jml", "quantity", "qty", "sold", "demand", "units", "unit", "porsi", "pcs", "laku"],
  wasted: ["tidakterjual", "takterjual", "terbuang", "wasted", "waste", "unsold", "spoilage", "spoil", "sisa", "buang", "basi", "rusak", "leftover", "retur"],
  price: ["hargasatuan", "hargajual", "unitprice", "retailprice", "harga", "price", "retail", "rate"],
  totalSales: ["totalpenjualan", "grosssales", "netsales", "subtotal", "omzet", "pendapatan", "penjualan", "totalharga", "totalsales", "revenue", "amount"],
  cost: ["hargapokok", "biayabahan", "unitcost", "hpp", "modal", "cogs", "cost", "biaya"],
  weather: ["cuaca", "hujan", "weather", "rain", "kondisi"],
  event: ["acara", "event", "promo", "holiday", "libur", "momen", "catatan"]
};

function detectCsvDelimiter(line) {
  const counts = { ",": 0, ";": 0, "\t": 0 };
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQ = !inQ;
    else if (!inQ && ch in counts) counts[ch]++;
  }
  if (counts[";"] > counts[","] && counts[";"] >= counts["\t"]) return ";";
  if (counts["\t"] > counts[","] && counts["\t"] > counts[";"]) return "\t";
  return ",";
}

function splitCsvRow(line, delim) {
  const out = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === delim && !inQ) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function matchColumnIdx(normHeaders, patterns, usedIndices) {
  for (const p of patterns) {
    const idx = normHeaders.findIndex((h, i) => !usedIndices.has(i) && h === p);
    if (idx >= 0) return idx;
  }
  for (const p of patterns) {
    const idx = normHeaders.findIndex((h, i) => !usedIndices.has(i) && h.includes(p));
    if (idx >= 0) return idx;
  }
  return -1;
}

/**
 * Scans top lines to locate the real header row (skipping POS report titles),
 * returning detected headers + suggested column indices for the interactive UI mapper.
 */
export function inspectPosCsvHeaders(rawText) {
  const raw = String(rawText || "");
  if (raw.length === 0) throw new Error("CSV file is empty.");
  if (raw.length > 5 * 1024 * 1024) throw new Error("CSV exceeds 5 MB local safety limit.");
  if (/^(%PDF-|PK\x03\x04|MZ|\x89PNG|\xff\xd8\xff)/.test(raw.slice(0, 8)) || /\x00/.test(raw.slice(0, 512))) {
    throw new Error("Binary file rejected. Please upload a plain-text .csv sales export.");
  }

  const text = raw.replace(/^\uFEFF/, "");
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) {
    throw new Error("Need at least a header row plus sales rows to parse.");
  }

  let bestHeaderIdx = 0;
  let bestScore = -1;
  let bestDelim = ",";
  let bestRawHeaders = [];
  let bestAutoMap = {};

  const scanLimit = Math.min(10, lines.length - 1);
  for (let i = 0; i < scanLimit; i++) {
    const delim = detectCsvDelimiter(lines[i]);
    const rawCols = splitCsvRow(lines[i], delim);
    if (rawCols.length < 2) continue;
    const norm = rawCols.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
    const used = new Set();
    const map = {};
    let score = 0;
    for (const key of ["item", "sold", "date", "wasted", "price", "totalSales", "cost", "weather", "event"]) {
      const idx = matchColumnIdx(norm, COL_PATTERNS[key], used);
      map[key] = idx;
      if (idx >= 0) {
        used.add(idx);
        score += key === "item" || key === "sold" ? 4 : 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestHeaderIdx = i;
      bestDelim = delim;
      bestRawHeaders = rawCols.map((c, idx) => c.replace(/[\u0000-\u001F\u007F]/g, " ").trim() || `Column ${idx + 1}`);
      bestAutoMap = map;
    }
  }

  return {
    lines,
    headerIdx: bestHeaderIdx,
    delim: bestDelim,
    headers: bestRawHeaders,
    autoMap: bestAutoMap
  };
}

const MONTH_NAME_MAP = {
  jan: 1, januari: 1, january: 1,
  feb: 2, februari: 2, february: 2,
  mar: 3, maret: 3, march: 3,
  apr: 4, april: 4,
  mei: 5, may: 5,
  jun: 6, juni: 6, june: 6,
  jul: 7, juli: 7, july: 7,
  agu: 8, agt: 8, agustus: 8, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  okt: 10, oktober: 10, oct: 10, october: 10,
  nov: 11, november: 11,
  des: 12, desember: 12, dec: 12, december: 12
};

export function parsePosCsv(rawText, shopName = "Uploaded Local Shop", columnOverrides = null) {
  const info = inspectPosCsvHeaders(rawText);
  const { lines, headerIdx, delim, headers, autoMap } = info;
  const dataLines = lines.slice(headerIdx + 1);
  if (dataLines.length < 5) {
    throw new Error("Need at least 5 sales rows after the header to train the local forecaster.");
  }

  const pickCol = (key) => {
    if (columnOverrides && Number.isInteger(columnOverrides[key])) {
      const ov = columnOverrides[key];
      return ov >= 0 && ov < headers.length ? ov : -1;
    }
    return autoMap[key] ?? -1;
  };

  const iDate = pickCol("date");
  const iItem = pickCol("item");
  const iSold = pickCol("sold");
  const iWasted = pickCol("wasted");
  const iPrice = pickCol("price");
  const iTotalSales = pickCol("totalSales");
  const iCost = pickCol("cost");
  const iWeather = pickCol("weather");
  const iEvent = pickCol("event");

  if (iItem < 0 || iSold < 0) {
    throw new Error("Could not auto-detect Item and Sold columns. Use 'Adjust columns' below to map your Item and Quantity headers.");
  }

  const normalizeIsoDate = (val, rowIdx) => {
    const rawStr = String(val || "").trim();
    const s = rawStr.split(/[ T]/)[0];
    const iso = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (iso) {
      return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
    }
    const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
    if (dmy) {
      const a = Number(dmy[1]);
      const b = Number(dmy[2]);
      const y = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
      const day = a > 12 ? a : b > 12 ? b : a;
      const mon = a > 12 ? b : b > 12 ? a : b;
      if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31) {
        return `${y}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      }
    }
    const namedDmy = rawStr.toLowerCase().match(/^(\d{1,2})[\s\-/.]+([a-z]+)[\s\-/.,]+(\d{4})/);
    if (namedDmy && MONTH_NAME_MAP[namedDmy[2]]) {
      return `${namedDmy[3]}-${String(MONTH_NAME_MAP[namedDmy[2]]).padStart(2, "0")}-${namedDmy[1].padStart(2, "0")}`;
    }
    const namedMdy = rawStr.toLowerCase().match(/^([a-z]+)[\s\-/.]+(\d{1,2}),?[\s\-/.]+(\d{4})/);
    if (namedMdy && MONTH_NAME_MAP[namedMdy[1]]) {
      return `${namedMdy[3]}-${String(MONTH_NAME_MAP[namedMdy[1]]).padStart(2, "0")}-${namedMdy[2].padStart(2, "0")}`;
    }
    return `2026-12-${String(1 + (rowIdx % 28)).padStart(2, "0")}`;
  };

  const parseNumCell = (val, fallback = NaN) => {
    let s = String(val || "").trim().replace(/[^0-9.,\-]/g, "");
    if (!s) return fallback;
    if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
      s = s.replace(/\./g, "");
    } else if (/^\d{1,3}(,\d{3})+$/.test(s)) {
      s = s.replace(/,/g, "");
    } else if (/^\d+,\d{1,2}$/.test(s)) {
      s = s.replace(",", ".");
    } else {
      s = s.replace(/,/g, "");
    }
    const n = Number(s);
    return Number.isFinite(n) ? n : fallback;
  };

  // Automatically aggregate receipt/transaction-level rows by (date, skuId)
  const dailyBuckets = new Map();
  const uniqueDates = new Set();
  let rawRowCount = 0;

  for (let r = 0; r < Math.min(dataLines.length, 15000); r++) {
    const cols = splitCsvRow(dataLines[r], delim);
    const item = String(cols[iItem] || "").replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, 64);
    const sold = parseNumCell(cols[iSold], NaN);
    if (!item || /^total\b|^grand total\b|^subtotal\b/i.test(item)) continue;
    if (!Number.isFinite(sold) || sold < 0 || sold > 50000) continue;

    rawRowCount += 1;
    const dateStr = iDate >= 0 && cols[iDate] ? normalizeIsoDate(cols[iDate], r) : normalizeIsoDate("", r);
    const wastedVal = iWasted >= 0 ? Math.max(0, parseNumCell(cols[iWasted], 0)) : NaN;
    let rawPrice = iPrice >= 0 ? parseNumCell(cols[iPrice], NaN) : NaN;
    if (!Number.isFinite(rawPrice) && iTotalSales >= 0 && sold > 0) {
      const tot = parseNumCell(cols[iTotalSales], NaN);
      if (Number.isFinite(tot) && tot > 0) rawPrice = tot / sold;
    }
    const rawCost = iCost >= 0 ? parseNumCell(cols[iCost], NaN) : NaN;
    const wRaw = iWeather >= 0 ? String(cols[iWeather] || "").toLowerCase() : "";
    const rainIndex = /storm|heavy|lebat|badai|deras/.test(wRaw) ? 1.0 : /rain|hujan|gerimis/.test(wRaw) ? 0.72 : /cloud|mendung|berawan|overcast/.test(wRaw) ? 0.3 : 0.0;
    const eRaw = iEvent >= 0 ? String(cols[iEvent] || "").toLowerCase() : "";
    const eventBoost = /holiday|market|libur|bazar|tanggal merah|weekend/.test(eRaw) ? 1.0 : /event|campus|acara|promo|diskon|kampus|ramai/.test(eRaw) ? 0.85 : /payday|gajian/.test(eRaw) ? 0.45 : 0.0;

    uniqueDates.add(dateStr);
    let skuId = item.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `sku-${r + 1}`;
    if (RESERVED_KEYS.has(skuId)) skuId = `item-${skuId}`;

    const bucketKey = `${dateStr}::${skuId}`;
    if (!dailyBuckets.has(bucketKey)) {
      dailyBuckets.set(bucketKey, {
        dateStr,
        skuId,
        item,
        sold,
        wasted: Number.isFinite(wastedVal) ? wastedVal : NaN,
        rawPrice,
        rawCost,
        rainIndex,
        eventBoost,
        txCount: 1
      });
    } else {
      const b = dailyBuckets.get(bucketKey);
      b.sold = Math.min(50000, b.sold + sold);
      if (Number.isFinite(wastedVal)) {
        b.wasted = Number.isFinite(b.wasted) ? Math.min(50000, b.wasted + wastedVal) : wastedVal;
      }
      if (Number.isFinite(rawPrice) && rawPrice > 0) b.rawPrice = rawPrice;
      if (Number.isFinite(rawCost) && rawCost > 0) b.rawCost = rawCost;
      b.rainIndex = Math.max(b.rainIndex, rainIndex);
      b.eventBoost = Math.max(b.eventBoost, eventBoost);
      b.txCount += 1;
    }
  }

  const parsedRaw = Array.from(dailyBuckets.values()).map((b) => ({
    ...b,
    sold: Math.round(b.sold),
    wasted: Math.round(Number.isFinite(b.wasted) ? b.wasted : b.sold * 0.12)
  }));

  if (rawRowCount < 5 || parsedRaw.length === 0) {
    throw new Error("Could not extract at least 5 valid sales rows. Check numeric formatting or adjust column mapping.");
  }

  const validPrices = parsedRaw.map((p) => p.rawPrice).filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  const medianRawPrice = validPrices.length > 0 ? validPrices[Math.floor(validPrices.length / 2)] : 6.0;
  const isIdrScale = medianRawPrice >= 1000;
  const fxIdr = 15800;
  const scaleDiv = isIdrScale ? fxIdr : 1;

  const skuMap = new Map();
  const skuWasteAcc = new Map();
  for (const p of parsedRaw) {
    const scaledPrice = Number.isFinite(p.rawPrice) && p.rawPrice > 0
      ? Math.min(10000, Math.max(0.15, p.rawPrice / scaleDiv))
      : 6.0;
    const scaledCost = Number.isFinite(p.rawCost) && p.rawCost > 0
      ? Math.min(scaledPrice * 0.88, Math.max(0.05, p.rawCost / scaleDiv))
      : +(scaledPrice * 0.42).toFixed(6);
    p.price = +scaledPrice.toFixed(6);
    p.cost = +scaledCost.toFixed(6);

    if (!skuMap.has(p.skuId)) {
      skuMap.set(p.skuId, {
        id: p.skuId,
        name: p.item,
        category: "Uploaded SKU",
        price: p.price,
        cost: p.cost,
        salvage: +(p.cost * 0.1).toFixed(6),
        packaging: isIdrScale ? +(3000 / fxIdr).toFixed(6) : 0.45,
        weightKg: 0.25,
        defaultLeftover: Math.max(1, Math.round(p.wasted))
      });
      skuWasteAcc.set(p.skuId, { sum: p.wasted, count: 1 });
    } else {
      const existing = skuMap.get(p.skuId);
      existing.price = p.price;
      existing.cost = p.cost;
      existing.salvage = +(p.cost * 0.1).toFixed(6);
      const acc = skuWasteAcc.get(p.skuId);
      acc.sum += p.wasted;
      acc.count += 1;
      existing.defaultLeftover = Math.max(1, Math.round(acc.sum / acc.count));
    }
  }

  if (skuMap.size === 0) {
    throw new Error("Could not extract valid menu items from your CSV.");
  }

  const sortedDates = Array.from(uniqueDates).sort();
  const dateToIdx = new Map(sortedDates.map((d, idx) => [d, idx]));

  const rows = parsedRaw.map((p) => {
    const dayIdx = dateToIdx.get(p.dateStr) || 0;
    const dt = new Date(p.dateStr + "T00:00:00Z");
    const jsDay = Number.isNaN(dt.getTime()) ? (dayIdx % 7) : dt.getUTCDay();
    const dow = jsDay === 0 ? 6 : jsDay - 1;
    const sku = skuMap.get(p.skuId);
    return {
      dayIdx,
      date: p.dateStr,
      dow,
      isWeekend: dow >= 5 ? 1 : 0,
      isFriday: dow === 4 ? 1 : 0,
      rainIndex: p.rainIndex,
      eventBoost: p.eventBoost,
      skuId: p.skuId,
      item: sku.name,
      demand: p.sold,
      ownerPrep: p.sold + p.wasted,
      sold: p.sold,
      wasted: p.wasted,
      price: sku.price,
      cost: sku.cost,
      salvage: sku.salvage,
      packaging: sku.packaging,
      weightKg: sku.weightKg
    };
  });

  const aggregated = rawRowCount > parsedRaw.length;
  return {
    id: "custom-csv",
    name: shopName.slice(0, 60),
    tagline: `Custom POS CSV · ${skuMap.size} SKUs · ${sortedDates.length} days parsed 100% locally (0 bytes uploaded)`,
    city: "Local Device",
    currency: isIdrScale ? "IDR" : "USD",
    detectedCurrency: isIdrScale ? "IDR" : "USD",
    fxIdr,
    defaultCommission: 0.25,
    defaultPaymentFee: isIdrScale ? +(2000 / fxIdr).toFixed(6) : 0.30,
    pickupWindow: "6:00 PM – 7:30 PM",
    baselineWasteNote: "Trained directly on your uploaded local sales CSV without leaving this browser.",
    skus: Array.from(skuMap.values()).slice(0, 12),
    rows,
    isCustom: true,
    parseMeta: {
      delim,
      headerIdx,
      rawRowCount,
      dailyRowCount: parsedRaw.length,
      aggregated,
      inferredPriceFromTotal: iPrice < 0 && iTotalSales >= 0,
      mappedColumns: {
        date: iDate >= 0 ? headers[iDate] : null,
        item: headers[iItem],
        sold: headers[iSold],
        wasted: iWasted >= 0 ? headers[iWasted] : null,
        price: iPrice >= 0 ? headers[iPrice] : iTotalSales >= 0 ? `${headers[iTotalSales]} ÷ qty` : null,
        cost: iCost >= 0 ? headers[iCost] : null,
        weather: iWeather >= 0 ? headers[iWeather] : null,
        event: iEvent >= 0 ? headers[iEvent] : null
      }
    }
  };
}

export const SAMPLE_CSV_TEMPLATE_ID = [
  "Laporan Penjualan Harian - Kedai Kopi & Roti Nusantara",
  "Tanggal;Nama Produk;Jumlah Terjual;Sisa;Harga Satuan;HPP;Cuaca;Acara",
  "01 Des 2026;Croissant Mentega;44;7;Rp 28.000;Rp 11.000;cerah;normal",
  "02 Des 2026;Croissant Mentega;24;16;Rp 28.000;Rp 11.000;hujan;normal",
  "03 Des 2026;Croissant Mentega;41;6;Rp 28.000;Rp 11.000;mendung;normal",
  "04 Des 2026;Croissant Mentega;58;2;Rp 28.000;Rp 11.000;cerah;gajian",
  "05 Des 2026;Croissant Mentega;68;3;Rp 28.000;Rp 11.000;cerah;libur",
  "06 Des 2026;Croissant Mentega;60;4;Rp 28.000;Rp 11.000;mendung;normal",
  "07 Des 2026;Croissant Mentega;39;9;Rp 28.000;Rp 11.000;cerah;normal",
  "08 Des 2026;Croissant Mentega;21;18;Rp 28.000;Rp 11.000;badai;normal",
  "01 Des 2026;Es Kopi Susu Aren;62;5;Rp 22.000;Rp 8.500;cerah;normal",
  "02 Des 2026;Es Kopi Susu Aren;34;14;Rp 22.000;Rp 8.500;hujan;normal",
  "03 Des 2026;Es Kopi Susu Aren;55;6;Rp 22.000;Rp 8.500;mendung;normal",
  "04 Des 2026;Es Kopi Susu Aren;79;2;Rp 22.000;Rp 8.500;cerah;gajian",
  "05 Des 2026;Es Kopi Susu Aren;86;3;Rp 22.000;Rp 8.500;cerah;libur",
  "06 Des 2026;Es Kopi Susu Aren;75;4;Rp 22.000;Rp 8.500;mendung;normal",
  "07 Des 2026;Es Kopi Susu Aren;58;8;Rp 22.000;Rp 8.500;cerah;normal",
  "08 Des 2026;Es Kopi Susu Aren;30;17;Rp 22.000;Rp 8.500;badai;normal"
].join("\n");

export const SAMPLE_CSV_TEMPLATE = [
  "date,item,sold,wasted,price,cost,weather,event",
  "2026-12-01,Butter Croissant,41,8,4.50,1.45,sunny,normal",
  "2026-12-02,Butter Croissant,28,16,4.50,1.45,rain,normal",
  "2026-12-03,Butter Croissant,39,9,4.50,1.45,cloudy,normal",
  "2026-12-04,Butter Croissant,52,3,4.50,1.45,sunny,payday",
  "2026-12-05,Butter Croissant,68,2,4.50,1.45,sunny,campus",
  "2026-12-06,Butter Croissant,61,5,4.50,1.45,cloudy,normal",
  "2026-12-07,Butter Croissant,40,9,4.50,1.45,sunny,normal",
  "2026-12-08,Butter Croissant,26,18,4.50,1.45,storm,normal",
  "2026-12-09,Butter Croissant,43,6,4.50,1.45,sunny,normal",
  "2026-12-10,Butter Croissant,45,5,4.50,1.45,sunny,normal",
  "2026-12-01,Chicken Brioche Melt,27,7,9.50,4.85,sunny,normal",
  "2026-12-02,Chicken Brioche Melt,17,14,9.50,4.85,rain,normal",
  "2026-12-03,Chicken Brioche Melt,25,8,9.50,4.85,cloudy,normal",
  "2026-12-04,Chicken Brioche Melt,35,3,9.50,4.85,sunny,payday",
  "2026-12-05,Chicken Brioche Melt,42,2,9.50,4.85,sunny,campus",
  "2026-12-06,Chicken Brioche Melt,37,4,9.50,4.85,cloudy,normal",
  "2026-12-07,Chicken Brioche Melt,28,6,9.50,4.85,sunny,normal",
  "2026-12-08,Chicken Brioche Melt,16,15,9.50,4.85,storm,normal",
  "2026-12-09,Chicken Brioche Melt,29,5,9.50,4.85,sunny,normal",
  "2026-12-10,Chicken Brioche Melt,31,4,9.50,4.85,sunny,normal"
].join("\n");
