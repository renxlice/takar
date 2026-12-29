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
  parsePosCsv,
  SAMPLE_CSV_TEMPLATE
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

function initLeftoversFromShop(shop) {
  const map = Object.create(null);
  for (const sku of shop.skus) {
    map[sku.id] = Number.isFinite(sku.defaultLeftover) ? sku.defaultLeftover : 5;
  }
  appState.leftovers = map;
}

// Interactive 3D Counter with hover inspection readout
const shelf3d = new ShelfVisualizer3D($("shelf-3d-canvas"), (hoveredItem) => {
  const hint = $("prep-hover-hint");
  if (!hint) return;
  if (!hoveredItem) {
    hint.textContent = "Solid Q* vs dashed waste cut";
  } else {
    hint.textContent = `${hoveredItem.name}: bake ${hoveredItem.optimalQ} (expected ${hoveredItem.muTomorrow}, CR ${hoveredItem.criticalRatio}%)`;
  }
});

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

  const upBtn = el("button", `sb-item${appState.activeShopId === "custom" ? " active" : ""}`);
  upBtn.type = "button";
  const dot = el("span", "sb-dot");
  upBtn.append(dot, el("span", "", "Upload POS CSV"));
  upBtn.addEventListener("click", () => {
    $("csv-drawer").classList.toggle("open");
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
  $("wb-shop-sub").textContent = `Trained on Days 1–${res.trainDays}, evaluated out-of-sample on unseen Days ${res.trainDays + 1}–${res.trainDays + res.testDays} in ${res.elapsedMs} ms`;

  $("kpi-profit-lift").textContent = fmtMoneyWhole(res.backtest.monthlyProfitLift, true);
  const takarRow = res.backtest.rows[0];
  const gutRow = res.backtest.rows[3];
  $("kpi-waste-rate").textContent = `${takarRow.wasteRatePct}%`;
  $("kpi-waste-baseline").textContent = `down from ${gutRow.wasteRatePct}%`;
  $("kpi-kg-saved").textContent = `${res.backtest.monthlyWasteKgSaved} kg`;

  $("prep-total-badge").textContent = `${res.summary.totalOptimalUnits} units · ${fmtMoneyWhole(res.summary.totalProjectedProfit)} est. profit`;
  $("prep-plain-summary").textContent =
    res.summary.totalAvoidedWasteUnits > 0
      ? `${res.scenario.dayName} (${res.scenario.weather.short}, ${res.scenario.event.short}): trims ${res.summary.totalAvoidedWasteUnits} excess units (${res.summary.totalAvoidedWasteKg} kg) vs usual batch`
      : `${res.scenario.dayName} (${res.scenario.weather.short}, ${res.scenario.event.short}): raises prep to ${res.summary.totalOptimalUnits} units to cover rush demand`;

  shelf3d.setCurrency(appState.currency, appState.shop.fxIdr || 15800);
  shelf3d.update(res.forecasts);

  // Prep sheet table — quiet aligned columns, no badge clutter
  const tbody = $("prep-table-body");
  tbody.replaceChildren();
  for (const f of res.forecasts) {
    const tr = document.createElement("tr");
    const tdItem = document.createElement("td");
    tdItem.append(el("div", "", f.name));
    tdItem.append(el("div", "sku-sub", `${f.category} · ${fmtMoney(f.price)}`));

    const tdExp = el("td", "num", `${f.muTomorrow} ± ${f.sigmaHat}`);
    const tdOpt = el("td", "num val-pos", `${f.optimalQ}`);
    const deltaSign = f.deltaUnits > 0 ? `+${f.deltaUnits}` : String(f.deltaUnits);
    const deltaCls = f.deltaUnits < 0 ? "num val-pos" : f.deltaUnits > 0 ? "num val-accent" : "num";
    const tdDelta = el("td", deltaCls, `${deltaSign}`);
    const tdCr = el("td", "num", `${f.criticalRatio}%`);

    tr.append(tdItem, tdExp, tdOpt, tdDelta, tdCr);
    tbody.appendChild(tr);
  }

  // Chronological out-of-sample backtest table
  $("bt-meta").textContent = `Trained strictly on Days 1–${res.trainDays} · Evaluated on unseen Days ${res.trainDays + 1}–${res.trainDays + res.testDays}`;
  $("bt-lift-pill").textContent = `${fmtMoney(res.backtest.weeklyProfitLift, true)}/wk vs gut-feel`;

  const btBody = $("bt-table-body");
  btBody.replaceChildren();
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

function renderMargins(marginRes) {
  $("lbl-comm-val").textContent = `${appState.commissionPct}%`;
  $("lbl-infl-val").textContent = `+${appState.inflationPct}%`;

  const kpiBleed = $("kpi-bleeding");
  kpiBleed.textContent = String(marginRes.bleedingCount);
  kpiBleed.className = `stat-figure ${marginRes.bleedingCount > 0 ? "negative" : "positive"}`;
  $("kpi-comm-sub").textContent = `at ${appState.commissionPct}% app fee`;
  $("sb-bleed-count").textContent = String(marginRes.bleedingCount);

  document.querySelectorAll("#comm-presets .seg-btn").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.comm) === appState.commissionPct);
  });

  const grid = $("margin-grid");
  grid.replaceChildren();
  const maxRef = Math.max(2, ...marginRes.items.map((i) => Math.max(i.dineInProfit, Math.abs(i.deliveryProfit))));

  for (const item of marginRes.items) {
    const row = el("div", `margin-row ${item.status}`);

    const colName = document.createElement("div");
    colName.append(el("div", "", item.name));
    colName.append(el("div", "sku-sub", `Retail ${fmtMoney(item.price)} · Cost ${fmtMoney(item.effectiveCost)} · Pack ${fmtMoney(item.packaging)}`));

    const bars = el("div", "mbar-group");
    const makeLine = (label, val, tone) => {
      const line = el("div", "mbar-line");
      line.append(el("span", "", label));
      const track = el("div", "mbar-track");
      const fill = el("div", `mbar-fill ${tone}`);
      const ratio = Math.max(0.04, Math.min(1, Math.abs(val) / maxRef));
      fill.style.transform = `scaleX(${ratio.toFixed(3)})`;
      track.append(fill);
      const valSpan = el("span", `num ${val <= 0 ? "val-neg" : ""}`, fmtMoney(val, true));
      valSpan.style.textAlign = "right";
      valSpan.style.fontFamily = "var(--mono)";
      line.append(track, valSpan);
      return line;
    };

    const barTone = item.status === "bleeding" ? "neg" : item.status === "thin" ? "warn" : "pos";
    bars.append(
      makeLine("In-shop", item.dineInProfit, "pos"),
      makeLine(`Delivery ${marginRes.commissionPct}%`, item.deliveryProfit, barTone)
    );

    const note = el(
      "div",
      "margin-note",
      item.status === "bleeding"
        ? `Losing ${fmtMoney(Math.abs(item.deliveryProfit))} per delivery order. Raise delivery menu price to ${fmtMoney(item.safeDeliveryPrice)} (+${item.markupPct}%) or keep direct pickup only.`
        : item.status === "thin"
          ? `Commission (${fmtMoney(item.commissionCut)}) leaves ${item.deliveryMarginPct}% net margin. Target delivery price: ${fmtMoney(item.safeDeliveryPrice)}.`
          : `Healthy after ${marginRes.commissionPct}% commission (${item.deliveryMarginPct}% net margin).`
    );

    row.append(colName, bars, note);
    grid.appendChild(row);
  }
}

function renderRescue() {
  const steppers = $("rescue-steppers");
  steppers.replaceChildren();

  const plan = buildSurplusRescuePlan(
    appState.shop.name,
    appState.shop.skus,
    appState.leftovers,
    appState.discountPct,
    appState.shop.pickupWindow
  );
  appState.lastRescue = plan;

  for (const sku of appState.shop.skus) {
    const qty = appState.leftovers[sku.id] ?? 0;
    const matchLine = plan.lines.find((l) => l.skuId === sku.id);
    const row = el("div", "stepper-row");

    const info = document.createElement("div");
    info.append(el("div", "", sku.name));
    info.append(
      el(
        "div",
        "sku-sub",
        matchLine
          ? `Rescue ${fmtMoney(matchLine.rescuePrice)}${matchLine.hitFloor ? " (floor protected)" : ""} · was ${fmtMoney(sku.price)}`
          : `Retail ${fmtMoney(sku.price)}`
      )
    );

    const ctrl = el("div", "stepper-ctrl");
    const minus = el("button", "step-btn", "−");
    minus.type = "button";
    minus.setAttribute("aria-label", `Decrease ${sku.name}`);
    minus.addEventListener("click", () => {
      appState.leftovers[sku.id] = Math.max(0, (appState.leftovers[sku.id] ?? 0) - 1);
      renderRescue();
    });
    const val = el("span", "step-qty", String(qty));
    const plus = el("button", "step-btn", "+");
    plus.type = "button";
    plus.setAttribute("aria-label", `Increase ${sku.name}`);
    plus.addEventListener("click", () => {
      appState.leftovers[sku.id] = Math.min(200, (appState.leftovers[sku.id] ?? 0) + 1);
      renderRescue();
    });
    ctrl.append(minus, val, plus);
    row.append(info, ctrl);
    steppers.appendChild(row);
  }

  $("rescue-discount-lbl").textContent = `${plan.discountPct}% off`;
  $("lbl-disc-val").textContent = `${plan.discountPct}%`;
  $("rkpi-cash").textContent = fmtMoney(plan.totalRescueCash);
  $("rkpi-kg").textContent = `${plan.totalFoodKg.toFixed(1)} kg`;
  $("rkpi-co2").textContent = `${plan.co2SavedKg.toFixed(1)} kg`;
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

function handleCsvInput(rawText, label) {
  const statusEl = $("csv-status");
  try {
    const parsed = parsePosCsv(rawText, label || "Uploaded local shop");
    appState.shop = parsed;
    appState.activeShopId = "custom";
    initLeftoversFromShop(parsed);
    statusEl.style.color = "var(--positive)";
    statusEl.textContent = `Loaded ${parsed.skus.length} SKUs (${parsed.rows.length} rows) locally — 0 bytes uploaded`;
    renderShopList();
    recomputeAndRenderAll();
    showToast("Trained local forecaster from CSV");
  } catch (err) {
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
    $("workbench").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  $("btn-close-csv").addEventListener("click", () => {
    $("csv-drawer").classList.remove("open");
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
    if (file.size > 5 * 1024 * 1024) {
      $("csv-status").style.color = "var(--negative)";
      $("csv-status").textContent = "File exceeds 5 MB safety limit";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const txt = String(reader.result || "");
      $("csv-paste-input").value = txt.slice(0, 20000);
      handleCsvInput(txt, file.name.replace(/\.[^.]+$/, ""));
    };
    reader.readAsText(file);
  }

  $("btn-load-sample-csv").addEventListener("click", () => {
    $("csv-paste-input").value = SAMPLE_CSV_TEMPLATE;
    handleCsvInput(SAMPLE_CSV_TEMPLATE, "Sample bakery CSV");
  });

  $("btn-download-template-csv").addEventListener("click", () => {
    downloadBlob(new Blob([SAMPLE_CSV_TEMPLATE], { type: "text/csv;charset=utf-8" }), "takar-pos-template.csv");
    showToast("Downloaded template CSV");
  });

  $("btn-run-csv").addEventListener("click", () => {
    handleCsvInput($("csv-paste-input").value, "Uploaded shop CSV");
  });

  $("rng-commission").addEventListener("input", (e) => {
    appState.commissionPct = Number(e.target.value);
    recomputeAndRenderAll();
  });

  document.querySelectorAll("#comm-presets .seg-btn").forEach((b) => {
    b.addEventListener("click", () => {
      appState.commissionPct = Number(b.dataset.comm);
      $("rng-commission").value = String(appState.commissionPct);
      recomputeAndRenderAll();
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
