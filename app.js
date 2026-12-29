import {
  SHOP_PRESETS,
  WEATHER_MODES,
  EVENT_MODES,
  DAY_NAMES,
  getPresetShopDataset,
  runShopForecastAndBacktest,
  analyzeDeliveryMargins,
  buildSurplusRescuePlan,
  exportPrepSheetCsv,
  inspectPosCsvHeaders,
  parsePosCsv,
  SAMPLE_CSV_TEMPLATE,
  SAMPLE_CSV_TEMPLATE_ID
} from "./src/engine.js";
import { ShelfVisualizer3D } from "./src/shelf3d.js";
import { renderRescuePosterCanvas } from "./src/poster.js";
import {
  safeStorageGet,
  safeStorageSet,
  installSelfHealingBoundary
} from "./src/resilience.js";

const $ = (id) => document.getElementById(id);

const appState = {
  shop: getPresetShopDataset("sora-bakery"),
  activeShopId: "sora-bakery",
  activeView: "prep", // prep | margin | rescue | proof
  currency: "USD",
  dow: 1, // Tue
  weatherId: "rain",
  eventId: "normal",
  commissionPct: 25,
  inflationPct: 0,
  discountPct: 40,
  waLang: "en",
  leftovers: Object.create(null),
  lastForecast: null,
  lastMargins: null,
  lastRescue: null
};

function fmtMoney(usd, signed = false) {
  const n = Number(usd) || 0;
  const sign = signed && n > 0 ? "+" : n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (appState.currency === "IDR") {
    const idr = Math.round(abs * (appState.shop.fxIdr || 15800));
    return `${sign}Rp ${idr.toLocaleString("id-ID")}`;
  }
  return `${sign}$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtMoneyWhole(usd, signed = false) {
  const n = Number(usd) || 0;
  const sign = signed && n > 0 ? "+" : n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (appState.currency === "IDR") {
    const idr = Math.round(abs * (appState.shop.fxIdr || 15800));
    return `${sign}Rp ${idr.toLocaleString("id-ID")}`;
  }
  return `${sign}$${Math.round(abs).toLocaleString("en-US")}`;
}

function showToast(msg) {
  const node = $("toast");
  if (!node) return;
  node.textContent = msg;
  node.classList.add("show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => node.classList.remove("show"), 2400);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}

const tweenRegistry = new Map();
function tweenMetric(elementId, targetVal, formatter) {
  const node = $(elementId);
  if (!node) return;
  const prev = tweenRegistry.has(elementId) ? tweenRegistry.get(elementId).val : targetVal;
  if (tweenRegistry.has(elementId) && tweenRegistry.get(elementId).raf) {
    cancelAnimationFrame(tweenRegistry.get(elementId).raf);
  }
  if (!Number.isFinite(prev) || !Number.isFinite(targetVal) || Math.abs(targetVal - prev) < 0.001) {
    tweenRegistry.set(elementId, { val: targetVal, raf: null });
    node.textContent = formatter(targetVal);
    return;
  }
  const start = performance.now();
  const dur = 260;
  const state = { val: prev, raf: null };
  tweenRegistry.set(elementId, state);
  const step = (now) => {
    const t = Math.min(1, (now - start) / dur);
    const eased = 1 - Math.pow(1 - t, 3);
    const cur = prev + (targetVal - prev) * eased;
    state.val = cur;
    node.textContent = formatter(cur);
    if (t < 1) {
      state.raf = requestAnimationFrame(step);
    } else {
      state.val = targetVal;
      state.raf = null;
      node.textContent = formatter(targetVal);
    }
  };
  state.raf = requestAnimationFrame(step);
}

function initLeftoversFromShop(shop) {
  const map = Object.create(null);
  for (const sku of shop.skus) {
    map[sku.id] = Number.isFinite(sku.defaultLeftover) ? sku.defaultLeftover : 5;
  }
  appState.leftovers = map;
}

// Interactive 3D Counter — hover readout renders directly inside the 3D canvas (zero DOM reflow/jitter)
const shelf3d = new ShelfVisualizer3D($("shelf-3d-canvas"), null);

function setActiveView(viewId, scrollIntoWorkbench = false) {
  const valid = ["prep", "margin", "rescue", "proof"];
  const next = valid.includes(viewId) ? viewId : "prep";
  appState.activeView = next;

  document.querySelectorAll(".view-pane").forEach((pane) => {
    pane.classList.toggle("active", pane.id === `view-${next}`);
  });
  document.querySelectorAll("#view-nav .sb-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === next);
  });
  document.querySelectorAll(".nav-links .nav-link").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.navView === next);
  });

  if (next === "prep") {
    requestAnimationFrame(() => shelf3d.drawFrame());
  } else if (next === "rescue" && appState.lastRescue) {
    requestAnimationFrame(() => {
      renderRescuePosterCanvas($("rescue-poster-canvas"), appState.lastRescue, appState.currency, appState.shop.fxIdr || 15800);
    });
  }

  if (scrollIntoWorkbench) {
    $("workbench").scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function renderShopList() {
  const list = $("shop-list");
  list.replaceChildren();

  SHOP_PRESETS.forEach((p) => {
    const btn = el("button", `sb-item${appState.activeShopId === p.id ? " active" : ""}`);
    btn.type = "button";
    btn.append(
      el("span", "sb-dot"),
      el("span", "", p.name.replace(" Neighborhood", "").replace(" & Kopi Kiosk", "").replace(" Corner", ""))
    );
    btn.addEventListener("click", () => {
      appState.activeShopId = p.id;
      appState.shop = getPresetShopDataset(p.id);
      appState.commissionPct = Math.round((appState.shop.defaultCommission || 0.25) * 100);
      $("rng-commission").value = String(appState.commissionPct);
      initLeftoversFromShop(appState.shop);
      $("csv-drawer").classList.remove("open");
      renderShopList();
      recomputeAndRenderAll();
    });
    list.appendChild(btn);
  });

  const csvOpen = $("csv-drawer") && $("csv-drawer").classList.contains("open");
  const upBtn = el("button", `sb-item${appState.activeShopId === "custom" || csvOpen ? " active" : ""}`);
  upBtn.type = "button";
  const dot = el("span", "sb-dot");
  upBtn.append(dot, el("span", "", "Upload POS CSV"));
  upBtn.addEventListener("click", () => {
    const drawer = $("csv-drawer");
    drawer.classList.add("open");
    renderShopList();
    drawer.scrollIntoView({ behavior: "smooth", block: "nearest" });
    const ta = $("csv-paste-input");
    if (ta) setTimeout(() => ta.focus({ preventScroll: true }), 180);
  });
  list.appendChild(upBtn);
}

function renderSegmentedControls() {
  const dayWrap = $("ctrl-day");
  dayWrap.replaceChildren();
  DAY_NAMES.forEach((d, idx) => {
    const b = el("button", `seg-btn${appState.dow === idx ? " active" : ""}`, d);
    b.type = "button";
    b.addEventListener("click", () => {
      appState.dow = idx;
      renderSegmentedControls();
      recomputeAndRenderAll();
    });
    dayWrap.appendChild(b);
  });

  const wWrap = $("ctrl-weather");
  wWrap.replaceChildren();
  WEATHER_MODES.forEach((w) => {
    const b = el("button", `seg-btn${appState.weatherId === w.id ? " active" : ""}`, w.short);
    b.type = "button";
    b.title = w.label;
    b.addEventListener("click", () => {
      appState.weatherId = w.id;
      renderSegmentedControls();
      recomputeAndRenderAll();
    });
    wWrap.appendChild(b);
  });

  const eWrap = $("ctrl-event");
  eWrap.replaceChildren();
  EVENT_MODES.forEach((ev) => {
    const b = el("button", `seg-btn${appState.eventId === ev.id ? " active" : ""}`, ev.short);
    b.type = "button";
    b.title = ev.label;
    b.addEventListener("click", () => {
      appState.eventId = ev.id;
      renderSegmentedControls();
      recomputeAndRenderAll();
    });
    eWrap.appendChild(b);
  });
}

function renderPrepAndBacktest(res) {
  $("wb-shop-title").textContent = appState.shop.name;
  const hasBt = res.backtest && res.backtest.hasBacktest;
  $("wb-shop-sub").textContent = hasBt
    ? `Trained on Days 1–${res.trainDays}, evaluated out-of-sample on unseen Days ${res.trainDays + 1}–${res.trainDays + res.testDays} in ${res.elapsedMs} ms`
    : `Trained on ${res.totalDays || 1} day(s) in ${res.elapsedMs} ms · Add 5+ distinct daily dates for chronological out-of-sample backtest`;

  const takarRow = res.backtest.rows[0];
  const gutRow = res.backtest.rows[3];
  if (hasBt) {
    tweenMetric("kpi-profit-lift", res.backtest.monthlyProfitLift, (v) => fmtMoneyWhole(v, true));
    tweenMetric("kpi-waste-rate", takarRow.wasteRatePct, (v) => `${v.toFixed(1)}%`);
    $("kpi-waste-baseline").textContent = `down from ${gutRow.wasteRatePct}%`;
    tweenMetric("kpi-kg-saved", res.backtest.monthlyWasteKgSaved, (v) => `${v.toFixed(1)} kg`);
  } else {
    $("kpi-profit-lift").textContent = "—";
    $("kpi-waste-rate").textContent = "—";
    $("kpi-waste-baseline").textContent = "need 5+ daily dates";
    $("kpi-kg-saved").textContent = "—";
  }

  $("prep-total-badge").textContent = `${res.summary.totalOptimalUnits} units · ${fmtMoneyWhole(res.summary.totalProjectedProfit)} est. profit`;
  $("prep-plain-summary").textContent =
    res.summary.totalAvoidedWasteUnits > 0
      ? `${res.scenario.dayName} (${res.scenario.weather.short}, ${res.scenario.event.short}): trims ${res.summary.totalAvoidedWasteUnits} excess units (${res.summary.totalAvoidedWasteKg} kg) vs usual batch`
      : `${res.scenario.dayName} (${res.scenario.weather.short}, ${res.scenario.event.short}): raises prep to ${res.summary.totalOptimalUnits} units to cover rush demand`;

  shelf3d.setCurrency(appState.currency, appState.shop.fxIdr || 15800);
  shelf3d.update(res.forecasts);

  // Prep sheet table — reconcile in-place when same shop (zero flicker), animate only on shop switch
  const tbody = $("prep-table-body");
  const prepKey = res.forecasts.map((f) => f.skuId).join("|");
  if (tbody.dataset.skuKey !== prepKey) {
    tbody.dataset.skuKey = prepKey;
    tbody.replaceChildren();
    res.forecasts.forEach((f, idx) => {
      const tr = document.createElement("tr");
      tr.className = "anim-row";
      tr.style.animationDelay = `${idx * 35}ms`;
      tr.addEventListener("mouseenter", () => shelf3d.setExternalHighlight(idx));
      tr.addEventListener("mouseleave", () => shelf3d.setExternalHighlight(-1));

      const tdItem = document.createElement("td");
      const nameDiv = el("div", "", f.name);
      const subDiv = el("div", "sku-sub", "");
      tdItem.append(nameDiv, subDiv);

      const tdExp = el("td", "num", "");
      const tdOpt = el("td", "num val-pos", "");
      const tdDelta = el("td", "num", "");
      const tdCr = el("td", "num", "");

      tr._refs = { nameDiv, subDiv, tdExp, tdOpt, tdDelta, tdCr };
      tr.append(tdItem, tdExp, tdOpt, tdDelta, tdCr);
      tbody.appendChild(tr);
    });
  }
  res.forecasts.forEach((f, idx) => {
    const tr = tbody.children[idx];
    if (!tr || !tr._refs) return;
    const { nameDiv, subDiv, tdExp, tdOpt, tdDelta, tdCr } = tr._refs;
    nameDiv.textContent = f.name;
    subDiv.textContent = `${f.category} · ${fmtMoney(f.price)}`;
    tdExp.textContent = `${f.muTomorrow} ± ${f.sigmaHat}`;
    tdOpt.textContent = `${f.optimalQ}`;
    const deltaSign = f.deltaUnits > 0 ? `+${f.deltaUnits}` : String(f.deltaUnits);
    tdDelta.className = f.deltaUnits < 0 ? "num val-pos" : f.deltaUnits > 0 ? "num val-accent" : "num";
    tdDelta.textContent = deltaSign;
    tdCr.textContent = `${f.criticalRatio}%`;
  });

  // Chronological out-of-sample backtest table
  $("bt-meta").textContent = hasBt
    ? `Trained strictly on Days 1–${res.trainDays} · Evaluated on unseen Days ${res.trainDays + 1}–${res.trainDays + res.testDays}`
    : "Upload at least 5 distinct daily dates per SKU to run chronological out-of-sample backtesting";
  $("bt-lift-pill").textContent = hasBt
    ? `${fmtMoney(res.backtest.weeklyProfitLift, true)}/week vs gut-feel`
    : "Forecast active · Backtest pending";

  const btBody = $("bt-table-body");
  btBody.replaceChildren();
  if (!hasBt) {
    const tr = document.createElement("tr");
    const td = el("td", "", "Tomorrow’s Ridge + Newsvendor bake sheet above is live. Add 5+ daily dates per SKU to unlock unseen-day backtesting.");
    td.colSpan = 5;
    td.style.color = "var(--text-muted)";
    tr.appendChild(td);
    btBody.appendChild(tr);
  } else {
    res.backtest.rows.forEach((row, idx) => {
      const tr = document.createElement("tr");
      if (idx === 0) tr.className = "row-highlight";
      const tdName = el("td", idx === 0 ? "val-pos" : "", row.name);
      tr.append(
        tdName,
        el("td", "num", fmtMoney(row.profit)),
        el("td", "num", `${row.wasteRatePct}%`),
        el("td", "num", `${row.stockoutRatePct}%`),
        el("td", "num", `${row.wasteKg} kg`)
      );
      btBody.appendChild(tr);
    });
  }
}

function renderMargins(marginRes) {
  $("lbl-comm-val").textContent = `${appState.commissionPct}%`;
  $("lbl-infl-val").textContent = `+${appState.inflationPct}%`;

  const kpiBleed = $("kpi-bleeding");
  kpiBleed.textContent = String(marginRes.bleedingCount);
  kpiBleed.className = `stat-figure ${marginRes.bleedingCount > 0 ? "negative" : "positive"}`;
  $("kpi-comm-sub").textContent = `at ${appState.commissionPct}% app fee`;
  const sbBleed = $("sb-bleed-count");
  if (marginRes.bleedingCount > 0) {
    sbBleed.textContent = `${marginRes.bleedingCount} loss`;
    sbBleed.className = "sb-meta sb-meta-neg";
  } else {
    sbBleed.textContent = "12:00";
    sbBleed.className = "sb-meta";
  }

  document.querySelectorAll("#comm-presets .seg-btn").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.comm) === appState.commissionPct);
  });

  // Reconcile delivery ledger rows in-place when scrubbing sliders (zero flicker, smooth bar transitions)
  const tbody = $("margin-grid");
  const marginKey = marginRes.items.map((i) => i.skuId).join("|");
  if (tbody.dataset.skuKey !== marginKey) {
    tbody.dataset.skuKey = marginKey;
    tbody.replaceChildren();
    marginRes.items.forEach((item, idx) => {
      const tr = document.createElement("tr");
      tr.className = "anim-row";
      tr.style.animationDelay = `${idx * 35}ms`;

      const tdName = document.createElement("td");
      const head = el("div", "sku-cell-head");
      const dot = el("span", "status-dot");
      const nameSpan = el("span", "", item.name);
      head.append(dot, nameSpan);
      const subCost = el("div", "sku-sub", "");
      tdName.append(head, subCost);

      const tdInShop = el("td", "num val-pos", "");

      const tdDeliv = document.createElement("td");
      const delivVal = el("div", "", "");
      const delivSub = el("div", "sku-sub", "");
      tdDeliv.append(delivVal, delivSub);

      const tdBar = document.createElement("td");
      const bar = el("div", "split-bar");
      const sCogs = el("div", "split-seg cogs");
      const sFee = el("div", "split-seg fee");
      const sNet = el("div", "split-seg net-pos");
      bar.append(sCogs, sFee, sNet);
      const feeSub = el("div", "sku-sub", "");
      tdBar.append(bar, feeSub);

      const tdAct = el("td", "margin-action-cell");

      tr._refs = { dot, nameSpan, subCost, tdInShop, tdDeliv, delivVal, delivSub, sCogs, sFee, sNet, feeSub, tdAct };
      tr.append(tdName, tdInShop, tdDeliv, tdBar, tdAct);
      tbody.appendChild(tr);
    });
  }

  marginRes.items.forEach((item, idx) => {
    const tr = tbody.children[idx];
    if (!tr || !tr._refs) return;
    const { dot, nameSpan, subCost, tdInShop, tdDeliv, delivVal, delivSub, sCogs, sFee, sNet, feeSub, tdAct } = tr._refs;

    tr.classList.toggle("is-bleeding", item.status === "bleeding");
    dot.className = `status-dot ${item.status}`;
    nameSpan.textContent = item.name;
    subCost.textContent = `Retail ${fmtMoney(item.price)} · Cost ${fmtMoney(item.effectiveCost)} · Pack ${fmtMoney(item.packaging)}`;
    tdInShop.textContent = fmtMoney(item.dineInProfit, true);

    const delivCls = item.status === "bleeding" ? "val-neg" : item.status === "thin" ? "val-accent" : "val-pos";
    tdDeliv.className = `num ${delivCls}`;
    delivVal.textContent = fmtMoney(item.deliveryProfit, true);
    delivSub.textContent = `${item.deliveryMarginPct}% margin`;

    const totalDenom = Math.max(item.price, item.effectiveCost + item.packaging + item.commissionCut + (item.paymentFee || 0.3));
    const cogsPct = Math.min(100, Math.round(((item.effectiveCost + item.packaging) / totalDenom) * 100));
    const feePct = Math.min(100 - cogsPct, Math.round(((item.commissionCut + (item.paymentFee || 0.3)) / totalDenom) * 100));
    const netPct = Math.max(0, 100 - cogsPct - feePct);

    sCogs.style.width = `${cogsPct}%`;
    sFee.style.width = `${feePct}%`;
    sNet.className = `split-seg ${item.status === "bleeding" ? "net-neg" : item.status === "thin" ? "net-warn" : "net-pos"}`;
    sNet.style.width = `${item.deliveryProfit <= 0 ? 0 : netPct}%`;
    feeSub.textContent = `App fee ${fmtMoney(item.commissionCut)}`;

    const actSig = `${item.status}|${item.safeDeliveryPrice}|${item.markupPct}|${appState.currency}`;
    if (tdAct.dataset.sig !== actSig) {
      tdAct.dataset.sig = actSig;
      tdAct.replaceChildren();
      if (item.status === "bleeding") {
        tdAct.append(
          document.createTextNode("Losing cash. Set delivery to "),
          el("strong", "val-neg", fmtMoney(item.safeDeliveryPrice)),
          document.createTextNode(` (+${item.markupPct}%) or pickup only`)
        );
      } else if (item.status === "thin") {
        tdAct.append(
          document.createTextNode("Thin margin. Target "),
          el("strong", "val-accent", fmtMoney(item.safeDeliveryPrice)),
          document.createTextNode(" on delivery apps")
        );
      } else {
        tdAct.append(document.createTextNode("Healthy on delivery apps"));
      }
    }
  });
}

function renderRescue() {
  const steppers = $("rescue-steppers");

  const plan = buildSurplusRescuePlan(
    appState.shop.name,
    appState.shop.skus,
    appState.leftovers,
    appState.discountPct,
    appState.shop.pickupWindow
  );
  appState.lastRescue = plan;

  const rescueKey = appState.shop.skus.map((s) => s.id).join("|");
  if (steppers.dataset.skuKey !== rescueKey) {
    steppers.dataset.skuKey = rescueKey;
    steppers.replaceChildren();
    for (const sku of appState.shop.skus) {
      const row = el("div", "stepper-row");
      const info = document.createElement("div");
      const nameDiv = el("div", "", sku.name);
      const subDiv = el("div", "sku-sub", "");
      info.append(nameDiv, subDiv);

      const ctrl = el("div", "stepper-ctrl");
      const minus = el("button", "step-btn", "−");
      minus.type = "button";
      minus.setAttribute("aria-label", `Decrease ${sku.name}`);
      minus.addEventListener("click", () => {
        appState.leftovers[sku.id] = Math.max(0, (appState.leftovers[sku.id] ?? 0) - 1);
        renderRescue();
      });
      const val = el("span", "step-qty", "0");
      const plus = el("button", "step-btn", "+");
      plus.type = "button";
      plus.setAttribute("aria-label", `Increase ${sku.name}`);
      plus.addEventListener("click", () => {
        appState.leftovers[sku.id] = Math.min(200, (appState.leftovers[sku.id] ?? 0) + 1);
        renderRescue();
      });
      ctrl.append(minus, val, plus);
      row._refs = { nameDiv, subDiv, val };
      row.append(info, ctrl);
      steppers.appendChild(row);
    }
  }

  appState.shop.skus.forEach((sku, idx) => {
    const row = steppers.children[idx];
    if (!row || !row._refs) return;
    const qty = appState.leftovers[sku.id] ?? 0;
    const matchLine = plan.lines.find((l) => l.skuId === sku.id);
    row._refs.nameDiv.textContent = sku.name;
    row._refs.subDiv.textContent = matchLine
      ? `Rescue ${fmtMoney(matchLine.rescuePrice)}${matchLine.hitFloor ? " (floor protected)" : ""} · was ${fmtMoney(sku.price)}`
      : `Retail ${fmtMoney(sku.price)}`;
    row._refs.val.textContent = String(qty);
  });

  $("rescue-discount-lbl").textContent = `${plan.discountPct}% off`;
  $("lbl-disc-val").textContent = `${plan.discountPct}%`;
  tweenMetric("rkpi-cash", plan.totalRescueCash, (v) => fmtMoney(v));
  tweenMetric("rkpi-kg", plan.totalFoodKg, (v) => `${v.toFixed(1)} kg`);
  tweenMetric("rkpi-co2", plan.co2SavedKg, (v) => `${v.toFixed(1)} kg`);
  $("rescue-whatsapp").value = appState.waLang === "id" ? plan.whatsappId : plan.whatsappEn;

  renderRescuePosterCanvas($("rescue-poster-canvas"), plan, appState.currency, appState.shop.fxIdr || 15800);
}

function recomputeAndRenderAll() {
  const forecast = runShopForecastAndBacktest(appState.shop, {
    dow: appState.dow,
    weatherId: appState.weatherId,
    eventId: appState.eventId,
    inflationPct: appState.inflationPct
  });
  const margins = analyzeDeliveryMargins(appState.shop.skus, {
    commissionRate: appState.commissionPct / 100,
    paymentFee: appState.shop.defaultPaymentFee || 0.30,
    inflationPct: appState.inflationPct
  });
  appState.lastForecast = forecast;
  appState.lastMargins = margins;

  renderPrepAndBacktest(forecast);
  renderMargins(margins);
  renderRescue();
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

let lastUploadedCsvFullText = "";
let lastUploadedCsvPreview = "";
let lastCsvLabel = "Uploaded local shop";
let csvColumnOverrides = null;

const MAPPER_FIELDS = [
  { key: "item", label: "Item / Produk *" },
  { key: "sold", label: "Sold / Terjual *" },
  { key: "date", label: "Date / Tanggal" },
  { key: "price", label: "Price / Harga" },
  { key: "totalSales", label: "Total / Omzet" },
  { key: "cost", label: "Cost / HPP" },
  { key: "wasted", label: "Wasted / Sisa" },
  { key: "weather", label: "Weather / Cuaca" }
];

function renderCsvColumnMapper(rawText, forceOpen = false) {
  const bar = $("csv-detected-bar");
  const panel = $("csv-mapper-panel");
  const grid = $("csv-mapper-grid");
  const sumEl = $("csv-detected-summary");
  if (!bar || !panel || !grid || !sumEl) return null;

  try {
    const info = inspectPosCsvHeaders(rawText);
    const activeMap = { ...info.autoMap, ...(csvColumnOverrides || {}) };
    const delimName = info.delim === ";" ? "semicolon" : info.delim === "\t" ? "tab" : "comma";
    const parts = [];
    if (activeMap.item >= 0) parts.push(`Item → "${info.headers[activeMap.item]}"`);
    if (activeMap.sold >= 0) parts.push(`Sold → "${info.headers[activeMap.sold]}"`);
    if (activeMap.date >= 0) parts.push(`Date → "${info.headers[activeMap.date]}"`);
    if (activeMap.price >= 0) parts.push(`Price → "${info.headers[activeMap.price]}"`);
    else if (activeMap.totalSales >= 0) parts.push(`Price → "${info.headers[activeMap.totalSales]} ÷ qty"`);
    sumEl.textContent = parts.length
      ? `Auto-mapped (${delimName}): ${parts.join(" · ")}`
      : `Detected ${info.headers.length} columns (${delimName}) — pick Item & Sold below`;
    bar.hidden = false;

    grid.replaceChildren();
    for (const f of MAPPER_FIELDS) {
      const wrap = el("div", "mapper-field");
      const lbl = el("label", "", f.label);
      lbl.htmlFor = `map-col-${f.key}`;
      const sel = document.createElement("select");
      sel.id = `map-col-${f.key}`;
      sel.className = "mapper-select";

      const noneOpt = document.createElement("option");
      noneOpt.value = "-1";
      noneOpt.textContent = f.key === "item" || f.key === "sold" ? "— Select column —" : "Auto / None";
      sel.appendChild(noneOpt);

      info.headers.forEach((h, idx) => {
        const opt = document.createElement("option");
        opt.value = String(idx);
        opt.textContent = h.slice(0, 28);
        sel.appendChild(opt);
      });
      sel.value = String(activeMap[f.key] >= 0 ? activeMap[f.key] : -1);
      sel.addEventListener("change", () => {
        if (!csvColumnOverrides) csvColumnOverrides = { ...info.autoMap };
        csvColumnOverrides[f.key] = Number(sel.value);
        const taVal = $("csv-paste-input").value;
        const payload = lastUploadedCsvFullText && taVal === lastUploadedCsvPreview ? lastUploadedCsvFullText : taVal;
        handleCsvInput(payload, lastCsvLabel, true);
      });
      wrap.append(lbl, sel);
      grid.appendChild(wrap);
    }

    if (forceOpen || activeMap.item < 0 || activeMap.sold < 0) {
      panel.hidden = false;
    }
    return info;
  } catch {
    bar.hidden = true;
    panel.hidden = true;
    return null;
  }
}

function handleCsvInput(rawText, label, keepOverrides = false) {
  const statusEl = $("csv-status");
  lastCsvLabel = label || "Uploaded local shop";
  if (!keepOverrides) csvColumnOverrides = null;
  renderCsvColumnMapper(rawText, false);
  try {
    const parsed = parsePosCsv(rawText, lastCsvLabel, csvColumnOverrides);
    appState.shop = parsed;
    appState.activeShopId = "custom";
    if (parsed.detectedCurrency === "IDR") {
      appState.currency = "IDR";
      $("btn-cur-idr").classList.add("active");
      $("btn-cur-usd").classList.remove("active");
    } else {
      appState.currency = "USD";
      $("btn-cur-usd").classList.add("active");
      $("btn-cur-idr").classList.remove("active");
    }
    initLeftoversFromShop(parsed);
    renderShopList();
    recomputeAndRenderAll();
    const ms = appState.lastForecast ? appState.lastForecast.elapsedMs : 0;
    const curNote = parsed.detectedCurrency === "IDR" ? " · IDR detected" : "";
    const aggNote = parsed.parseMeta && parsed.parseMeta.aggregated
      ? ` · grouped ${parsed.parseMeta.rawRowCount} receipts`
      : "";
    statusEl.style.color = "var(--positive)";
    statusEl.textContent = `Loaded ${parsed.skus.length} SKUs (${parsed.rows.length} daily rows${aggNote}) in ${ms} ms${curNote} — 0 bytes uploaded`;
    if (appState.activeView === "proof") setActiveView("prep", false);
    showToast(`Trained on ${parsed.skus.length} SKUs in ${ms} ms`);
  } catch (err) {
    renderCsvColumnMapper(rawText, true);
    statusEl.style.color = "var(--negative)";
    statusEl.textContent = err.message || "Could not parse CSV";
  }
}

/* === INTERACTIVE 4-STEP SPOTLIGHT WALKTHROUGH === */
const TOUR_STEPS = [
  {
    targetId: "tour-target-shops",
    view: "prep",
    title: "Pick a local shop or load your POS CSV",
    body: "Start by switching between Sora Bakehouse, Kampus Bento, and Tani Market — or open Upload POS CSV to train directly on your own sales export with 0 bytes leaving your browser."
  },
  {
    targetId: "tour-target-3d",
    view: "prep",
    title: "Flip tomorrow’s weather and inspect the 3D counter",
    body: "Drag the 3D counter to orbit and hover any tray. Solid bars show Takar’s optimal Newsvendor batch Q*, while dashed caps show the over-prep waste trimmed before opening."
  },
  {
    targetId: "tour-target-margin",
    view: "margin",
    title: "Expose items losing cash on delivery apps",
    body: "Slide your real GrabFood, DoorDash, or Uber Eats commission and supplier inflation. Takar highlights negative-margin items in red and gives the exact safe delivery menu price."
  },
  {
    targetId: "tour-target-rescue",
    view: "rescue",
    title: "Turn 6 PM leftovers into direct neighborhood cash",
    body: "Tap unsold counts before closing to protect your packaging cost floor, copy bilingual English or Indonesian WhatsApp text, and download a 1080×1350 rescue poster with 0% app fees."
  }
];

let tourIdx = -1;

function positionTourOverlay() {
  if (tourIdx < 0 || tourIdx >= TOUR_STEPS.length) return;
  const step = TOUR_STEPS[tourIdx];
  const target = $(step.targetId);
  const ring = $("tour-ring");
  const card = $("tour-card");
  if (!target || !ring || !card) return;

  const rect = target.getBoundingClientRect();
  const pad = 6;
  ring.style.top = `${Math.max(8, rect.top - pad)}px`;
  ring.style.left = `${Math.max(8, rect.left - pad)}px`;
  ring.style.width = `${Math.min(window.innerWidth - 16, rect.width + pad * 2)}px`;
  ring.style.height = `${Math.min(window.innerHeight - 16, rect.height + pad * 2)}px`;

  // Place coach card cleanly beside or below the highlighted region without clipping viewport
  const cardW = 360;
  const cardH = 210;
  let left = rect.right + 16;
  let top = rect.top;
  if (left + cardW > window.innerWidth - 16) {
    left = Math.max(16, Math.min(rect.left, window.innerWidth - cardW - 16));
    top = rect.bottom + 14;
  }
  if (top + cardH > window.innerHeight - 16) {
    top = Math.max(70, rect.top - cardH - 14);
  }
  card.style.left = `${Math.round(left)}px`;
  card.style.top = `${Math.round(top)}px`;
}

function showTourStep(idx) {
  if (idx < 0 || idx >= TOUR_STEPS.length) {
    closeTour();
    return;
  }
  tourIdx = idx;
  const step = TOUR_STEPS[idx];
  setActiveView(step.view, false);

  $("tour-step-meta").textContent = `Step ${idx + 1} of ${TOUR_STEPS.length}`;
  $("tour-title").textContent = step.title;
  $("tour-body").textContent = step.body;
  $("tour-prev").style.visibility = idx === 0 ? "hidden" : "visible";
  $("tour-next").textContent = idx === TOUR_STEPS.length - 1 ? "Finish guide" : "Next step";

  const target = $(step.targetId);
  if (target) {
    target.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  $("tour-ring").classList.add("open");
  $("tour-card").classList.add("open");
  setTimeout(positionTourOverlay, 260);
  setTimeout(positionTourOverlay, 520);
}

function closeTour() {
  tourIdx = -1;
  $("tour-ring").classList.remove("open");
  $("tour-card").classList.remove("open");
  safeStorageSet("guide_seen", true);
}

function wireEvents() {
  // Top nav & sidebar view switching
  document.querySelectorAll("#view-nav .sb-item").forEach((btn) => {
    btn.addEventListener("click", () => setActiveView(btn.dataset.view, false));
  });
  document.querySelectorAll(".nav-links .nav-link").forEach((btn) => {
    btn.addEventListener("click", () => setActiveView(btn.dataset.navView, true));
  });

  $("btn-cur-usd").addEventListener("click", () => {
    appState.currency = "USD";
    $("btn-cur-usd").classList.add("active");
    $("btn-cur-idr").classList.remove("active");
    recomputeAndRenderAll();
  });

  $("btn-cur-idr").addEventListener("click", () => {
    appState.currency = "IDR";
    $("btn-cur-idr").classList.add("active");
    $("btn-cur-usd").classList.remove("active");
    recomputeAndRenderAll();
  });

  $("btn-hero-upload").addEventListener("click", () => {
    $("csv-drawer").classList.add("open");
    renderShopList();
    $("workbench").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  $("btn-close-csv").addEventListener("click", () => {
    $("csv-drawer").classList.remove("open");
    renderShopList();
  });

  $("btn-reset-3d").addEventListener("click", () => shelf3d.resetView());

  const dz = $("csv-dropzone");
  const fi = $("csv-file-input");
  dz.addEventListener("click", () => fi.click());
  dz.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fi.click(); }
  });
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) readUploadedCsvFile(f);
  });
  fi.addEventListener("change", () => {
    const f = fi.files && fi.files[0];
    if (f) readUploadedCsvFile(f);
    fi.value = "";
  });

  function readUploadedCsvFile(file) {
    const statusEl = $("csv-status");
    if (file.size > 5 * 1024 * 1024) {
      statusEl.style.color = "var(--negative)";
      statusEl.textContent = "File exceeds 5 MB safety limit";
      return;
    }
    statusEl.style.color = "var(--text-muted)";
    statusEl.textContent = `Reading ${file.name} locally…`;
    const reader = new FileReader();
    reader.onerror = () => {
      statusEl.style.color = "var(--negative)";
      statusEl.textContent = "Could not read local file. Check permissions or export as plain .csv.";
    };
    reader.onload = () => {
      const txt = String(reader.result || "");
      lastUploadedCsvFullText = txt;
      lastUploadedCsvPreview = txt.slice(0, 20000);
      $("csv-paste-input").value = lastUploadedCsvPreview;
      handleCsvInput(txt, file.name.replace(/\.[^.]+$/, ""));
    };
    reader.readAsText(file);
  }

  $("btn-load-sample-csv").addEventListener("click", () => {
    lastUploadedCsvFullText = "";
    lastUploadedCsvPreview = "";
    $("csv-paste-input").value = SAMPLE_CSV_TEMPLATE;
    handleCsvInput(SAMPLE_CSV_TEMPLATE, "Sample Bakery CSV");
  });

  $("btn-load-sample-csv-id").addEventListener("click", () => {
    lastUploadedCsvFullText = "";
    lastUploadedCsvPreview = "";
    $("csv-paste-input").value = SAMPLE_CSV_TEMPLATE_ID;
    handleCsvInput(SAMPLE_CSV_TEMPLATE_ID, "Kedai Kopi & Roti Nusantara");
  });

  $("btn-toggle-mapper").addEventListener("click", () => {
    const panel = $("csv-mapper-panel");
    if (panel) panel.hidden = !panel.hidden;
  });

  $("btn-download-template-csv").addEventListener("click", () => {
    downloadBlob(new Blob([SAMPLE_CSV_TEMPLATE], { type: "text/csv;charset=utf-8" }), "takar-pos-template.csv");
    showToast("Downloaded template CSV");
  });

  $("csv-paste-input").addEventListener("input", () => {
    csvColumnOverrides = null;
    lastCsvLabel = "Pasted shop CSV";
  });

  $("btn-run-csv").addEventListener("click", () => {
    const taVal = $("csv-paste-input").value;
    const payload = lastUploadedCsvFullText && taVal === lastUploadedCsvPreview ? lastUploadedCsvFullText : taVal;
    handleCsvInput(payload, lastCsvLabel, Boolean(csvColumnOverrides));
  });

  function recomputeMarginsOnly() {
    const margins = analyzeDeliveryMargins(appState.shop.skus, {
      commissionRate: appState.commissionPct / 100,
      paymentFee: appState.shop.defaultPaymentFee || 0.30,
      inflationPct: appState.inflationPct
    });
    appState.lastMargins = margins;
    renderMargins(margins);
  }

  $("rng-commission").addEventListener("input", (e) => {
    appState.commissionPct = Number(e.target.value);
    recomputeMarginsOnly();
  });

  document.querySelectorAll("#comm-presets .seg-btn").forEach((b) => {
    b.addEventListener("click", () => {
      appState.commissionPct = Number(b.dataset.comm);
      $("rng-commission").value = String(appState.commissionPct);
      recomputeMarginsOnly();
    });
  });

  $("rng-inflation").addEventListener("input", (e) => {
    appState.inflationPct = Number(e.target.value);
    recomputeAndRenderAll();
  });

  $("rng-discount").addEventListener("input", (e) => {
    appState.discountPct = Number(e.target.value);
    renderRescue();
  });

  $("btn-wa-en").addEventListener("click", () => {
    appState.waLang = "en";
    $("btn-wa-en").classList.add("active");
    $("btn-wa-id").classList.remove("active");
    renderRescue();
  });

  $("btn-wa-id").addEventListener("click", () => {
    appState.waLang = "id";
    $("btn-wa-id").classList.add("active");
    $("btn-wa-en").classList.remove("active");
    renderRescue();
  });

  $("btn-copy-wa").addEventListener("click", async () => {
    const txt = $("rescue-whatsapp").value;
    try {
      await navigator.clipboard.writeText(txt);
      showToast("Rescue broadcast copied");
    } catch {
      $("rescue-whatsapp").select();
      document.execCommand("copy");
      showToast("Rescue broadcast copied");
    }
  });

  $("btn-download-poster").addEventListener("click", () => {
    const canvas = $("rescue-poster-canvas");
    canvas.toBlob((blob) => {
      if (!blob) return;
      const slug = appState.shop.id || "local-shop";
      downloadBlob(blob, `takar-rescue-poster-${slug}.png`);
      showToast("Downloaded 1080×1350 rescue poster");
    }, "image/png");
  });

  $("btn-export-prep-csv").addEventListener("click", () => {
    if (!appState.lastForecast) return;
    const csv = exportPrepSheetCsv(appState.lastForecast);
    downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), `takar-prep-sheet-${appState.shop.id}.csv`);
    showToast("Exported formula-safe prep CSV");
  });

  $("btn-download-audit-json").addEventListener("click", () => {
    const payload = {
      generatedBy: "Takar v2.0.0 (browser-local, 0 bytes uploaded)",
      shop: appState.shop.name,
      forecast: appState.lastForecast,
      margins: appState.lastMargins,
      rescue: appState.lastRescue
    };
    downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }), `takar-shop-audit-${appState.shop.id}.json`);
    showToast("Exported shop audit JSON");
  });

  // Guided Spotlight Tour controls
  $("btn-guide").addEventListener("click", () => showTourStep(0));
  $("tour-skip").addEventListener("click", closeTour);
  $("tour-prev").addEventListener("click", () => showTourStep(tourIdx - 1));
  $("tour-next").addEventListener("click", () => showTourStep(tourIdx + 1));
  window.addEventListener("resize", positionTourOverlay);
  window.addEventListener("scroll", positionTourOverlay, { passive: true });
  window.addEventListener("keydown", (e) => {
    if (tourIdx < 0) return;
    if (e.key === "Escape") closeTour();
    if (e.key === "ArrowRight") showTourStep(tourIdx + 1);
    if (e.key === "ArrowLeft" && tourIdx > 0) showTourStep(tourIdx - 1);
  });
}

// Install self-healing runtime guard so corrupted state or unexpected browser faults recover automatically
installSelfHealingBoundary(() => {
  appState.shop = getPresetShopDataset("sora-bakery");
  appState.activeShopId = "sora-bakery";
  initLeftoversFromShop(appState.shop);
  renderShopList();
  recomputeAndRenderAll();
  const st = $("sb-runtime-status");
  if (st) st.textContent = "Recovered cleanly · Offline ready";
});

// Register offline PWA Service Worker
if ("serviceWorker" in navigator && window.location.protocol !== "file:") {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

// URL state hydration (direct shareable links to a shop/view/commission scenario)
try {
  const sp = new URLSearchParams(window.location.search);
  const qShop = sp.get("shop");
  if (qShop && SHOP_PRESETS.some((p) => p.id === qShop)) {
    appState.activeShopId = qShop;
    appState.shop = getPresetShopDataset(qShop);
    appState.commissionPct = Math.round((appState.shop.defaultCommission || 0.25) * 100);
  }
  if (sp.has("comm")) {
    const c = Number(sp.get("comm"));
    if (Number.isFinite(c) && c >= 0 && c <= 35) appState.commissionPct = Math.round(c);
  }
  if (sp.has("infl")) {
    const inf = Number(sp.get("infl"));
    if (Number.isFinite(inf) && inf >= 0 && inf <= 25) appState.inflationPct = Math.round(inf);
  }
  if (sp.has("view")) {
    appState.activeView = sp.get("view");
  }
  if (sp.get("csv") === "1") {
    $("csv-drawer").classList.add("open");
  }
  $("rng-commission").value = String(appState.commissionPct);
  $("rng-inflation").value = String(appState.inflationPct);
} catch {
  // Safe fallback defaults remain intact
}

// Boot
initLeftoversFromShop(appState.shop);
renderShopList();
renderSegmentedControls();
wireEvents();
recomputeAndRenderAll();
setActiveView(appState.activeView, false);

// Auto-launch gentle 4-step interactive spotlight guide on first visit
try {
  const skipGuide = new URLSearchParams(window.location.search).get("noguide") === "1";
  if (!skipGuide && !safeStorageGet("guide_seen", false)) {
    setTimeout(() => showTourStep(0), 650);
  }
} catch {
  // Ignore storage restrictions
}
