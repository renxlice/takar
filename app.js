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

const $ = (id) => document.getElementById(id);

const appState = {
  shop: getPresetShopDataset("sora-bakery"),
  activeShopTab: "sora-bakery", // preset id or "custom"
  currency: "USD",
  dow: 1, // Tue
  weatherId: "rain",
  eventId: "normal",
  commissionPct: 25,
  inflationPct: 0,
  discountPct: 40,
  waLang: "en",
  leftovers: {},
  lastForecast: null,
  lastMargins: null,
  lastRescue: null
};

const shelf3d = new ShelfVisualizer3D($("shelf-3d-canvas"));

function initLeftoversFromShop(shop) {
  const map = {};
  for (const sku of shop.skus) {
    map[sku.id] = Number.isFinite(sku.defaultLeftover) ? sku.defaultLeftover : 5;
  }
  appState.leftovers = map;
}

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
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove("show"), 2600);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}

function renderShopCards() {
  const strip = $("shop-strip");
  strip.replaceChildren();

  SHOP_PRESETS.forEach((p, idx) => {
    const btn = el("button", `shop-card${appState.activeShopTab === p.id ? " active" : ""}`);
    btn.type = "button";
    btn.append(
      el("div", "shop-idx", `0${idx + 1} · LIVE SAMPLE`),
      el("div", "shop-name", p.name),
      el("div", "shop-meta", p.tagline)
    );
    btn.addEventListener("click", () => {
      appState.activeShopTab = p.id;
      appState.shop = getPresetShopDataset(p.id);
      appState.commissionPct = Math.round((appState.shop.defaultCommission || 0.25) * 100);
      $("rng-commission").value = String(appState.commissionPct);
      initLeftoversFromShop(appState.shop);
      $("csv-studio").classList.remove("open");
      renderShopCards();
      recomputeAndRenderAll();
    });
    strip.appendChild(btn);
  });

  const upBtn = el("button", `shop-card${appState.activeShopTab === "custom" ? " active" : ""}`);
  upBtn.type = "button";
  upBtn.append(
    el("div", "shop-idx", "+ PRIVATE POS CSV"),
    el("div", "shop-name", "Upload or Paste Your CSV"),
    el("div", "shop-meta", "Square / Toast / Moka export · Parsed 100% locally in browser")
  );
  upBtn.addEventListener("click", () => {
    $("csv-studio").classList.toggle("open");
    if ($("csv-studio").classList.contains("open")) {
      $("csv-studio").scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  });
  strip.appendChild(upBtn);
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
  $("receipt-shop-name").textContent = appState.shop.name;
  $("receipt-speed").textContent = `Trained in ${res.elapsedMs} ms`;
  $("kpi-profit-lift").textContent = fmtMoneyWhole(res.backtest.monthlyProfitLift, true);
  const takarRow = res.backtest.rows[0];
  const gutRow = res.backtest.rows[3];
  $("kpi-waste-rate").textContent = `${takarRow.wasteRatePct}%`;
  $("kpi-waste-baseline").textContent = `down from ${gutRow.wasteRatePct}% gut-feel`;
  $("kpi-kg-saved").textContent = `${res.backtest.monthlyWasteKgSaved} kg`;
  $("receipt-note").textContent = appState.shop.baselineWasteNote;

  $("prep-total-badge").textContent = `${res.summary.totalOptimalUnits} units · ${fmtMoneyWhole(res.summary.totalProjectedProfit)} est. profit`;
  $("prep-plain-summary").textContent =
    res.summary.totalAvoidedWasteUnits > 0
      ? `For ${res.scenario.dayName} (${res.scenario.weather.label}, ${res.scenario.event.label}), Takar trims ${res.summary.totalAvoidedWasteUnits} excess units (${res.summary.totalAvoidedWasteKg} kg) compared to usual gut-feel batches while protecting stock on high-margin items.`
      : `For ${res.scenario.dayName} (${res.scenario.weather.label}, ${res.scenario.event.label}), demand surges above regular days — Takar raises prep to ${res.summary.totalOptimalUnits} units so you capture peak local foot traffic without running out early.`;

  shelf3d.setCurrency(appState.currency, appState.shop.fxIdr || 15800);
  shelf3d.update(res.forecasts);

  // Prep table
  const tbody = $("prep-table-body");
  tbody.replaceChildren();
  for (const f of res.forecasts) {
    const tr = document.createElement("tr");
    const tdItem = document.createElement("td");
    tdItem.append(el("strong", "", f.name));
    const sub = el("div", "", `${f.category} · ${fmtMoney(f.price)} retail`);
    sub.style.cssText = "font-size:11px;color:var(--ink-muted);";
    tdItem.append(sub);

    const tdExp = el("td", "mono-num", `${f.muTomorrow} ± ${f.sigmaHat}`);
    const tdOpt = document.createElement("td");
    tdOpt.append(el("span", "badge sage", `${f.optimalQ} units`));

    const tdDelta = document.createElement("td");
    const deltaSign = f.deltaUnits > 0 ? `+${f.deltaUnits}` : String(f.deltaUnits);
    const deltaClass = f.deltaUnits < 0 ? "badge sage" : f.deltaUnits > 0 ? "badge terracotta" : "badge amber";
    tdDelta.append(el("span", deltaClass, `${deltaSign} vs ${f.avgHistoricPrep}`));

    const tdCr = el("td", "mono-num", `${f.criticalRatio}%`);
    tr.append(tdItem, tdExp, tdOpt, tdDelta, tdCr);
    tbody.appendChild(tr);
  }

  // Backtest table
  $("bt-meta").textContent = `Trained strictly on Days 1–${res.trainDays} · Evaluated out-of-sample on unseen Days ${res.trainDays + 1}–${res.trainDays + res.testDays} (${res.elapsedMs} ms local)`;
  $("bt-lift-pill").textContent = `${fmtMoney(res.backtest.weeklyProfitLift, true)} / week vs. Gut-Feel`;

  const btBody = $("bt-table-body");
  btBody.replaceChildren();
  res.backtest.rows.forEach((row, idx) => {
    const tr = document.createElement("tr");
    if (idx === 0) tr.className = "bt-highlight-row";
    const tdName = document.createElement("td");
    tdName.append(el(idx === 0 ? "strong" : "span", "", row.name));
    if (idx === 0) {
      const winBadge = el("span", "badge sage", "Best");
      winBadge.style.marginLeft = "8px";
      tdName.append(winBadge);
    }
    tr.append(
      tdName,
      el("td", "mono-num", fmtMoney(row.profit)),
      el("td", "mono-num", `${row.wasteRatePct}%`),
      el("td", "mono-num", `${row.stockoutRatePct}%`),
      el("td", "mono-num", `${row.wasteKg} kg`)
    );
    btBody.appendChild(tr);
  });
}

function renderMargins(marginRes) {
  $("lbl-comm-val").textContent = `${appState.commissionPct}%`;
  $("lbl-infl-val").textContent = `+${appState.inflationPct}%`;
  $("kpi-bleeding").textContent = `${marginRes.bleedingCount} ${marginRes.bleedingCount === 1 ? "item" : "items"}`;
  $("kpi-bleeding").className = `kpi-value ${marginRes.bleedingCount > 0 ? "crimson" : "sage"}`;
  $("kpi-comm-sub").textContent = `at ${appState.commissionPct}% app fee`;

  document.querySelectorAll("#comm-presets .seg-btn").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.comm) === appState.commissionPct);
  });

  const grid = $("margin-grid");
  grid.replaceChildren();
  const maxRef = Math.max(2, ...marginRes.items.map((i) => Math.max(i.dineInProfit, Math.abs(i.deliveryProfit))));

  for (const item of marginRes.items) {
    const card = el("div", `margin-item ${item.status}`);
    const head = el("div", "margin-item-head");
    const left = document.createElement("div");
    left.append(el("strong", "", item.name));
    const sub = el("div", "", `Retail ${fmtMoney(item.price)} · Cost ${fmtMoney(item.effectiveCost)} · Pack ${fmtMoney(item.packaging)}`);
    sub.style.cssText = "font-size:11.5px;color:var(--ink-muted);margin-top:2px;";
    left.append(sub);

    const statusText =
      item.status === "bleeding" ? "Losing Money" : item.status === "thin" ? "Thin Margin" : "Healthy";
    const statusCls = item.status === "bleeding" ? "crimson" : item.status === "thin" ? "amber" : "sage";
    head.append(left, el("span", `badge ${statusCls}`, statusText));

    const bars = el("div", "margin-bars");

    const buildBarLine = (lbl, profitVal, cls) => {
      const row = el("div", "mbar-line");
      row.append(el("span", "", lbl));
      const track = el("div", "mbar-track");
      const fill = el("div", `mbar-fill ${cls}`);
      const pct = Math.max(4, Math.min(100, Math.round((Math.abs(profitVal) / maxRef) * 100)));
      fill.style.width = `${pct}%`;
      track.append(fill);
      const valSpan = el("span", "mono-num", fmtMoney(profitVal, true));
      valSpan.style.textAlign = "right";
      if (profitVal <= 0) valSpan.style.color = "var(--crimson)";
      row.append(track, valSpan);
      return row;
    };

    bars.append(
      buildBarLine("Direct / In-Shop", item.dineInProfit, "sage"),
      buildBarLine(`Delivery (${marginRes.commissionPct}%)`, item.deliveryProfit, statusCls)
    );

    const action = el(
      "div",
      "margin-action",
      item.status === "bleeding"
        ? `Alert: Every delivery order loses ${fmtMoney(Math.abs(item.deliveryProfit))}. Set delivery menu price to ${fmtMoney(item.safeDeliveryPrice)} (+${item.markupPct}%) or move to direct pickup bundles.`
        : item.status === "thin"
          ? `Commission cut (${fmtMoney(item.commissionCut)}) leaves only ${item.deliveryMarginPct}% margin. Recommended delivery price: ${fmtMoney(item.safeDeliveryPrice)}.`
          : `Healthy after ${marginRes.commissionPct}% commission (${item.deliveryMarginPct}% net margin per order).`
    );

    card.append(head, bars, action);
    grid.appendChild(card);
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
    info.append(el("strong", "", sku.name));
    const meta = el(
      "div",
      "",
      matchLine
        ? `Rescue ${fmtMoney(matchLine.rescuePrice)}${matchLine.hitFloor ? " (floor protected)" : ""} · was ${fmtMoney(sku.price)}`
        : `Retail ${fmtMoney(sku.price)}`
    );
    meta.style.cssText = "font-size:11.5px;color:var(--ink-muted);";
    info.append(meta);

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
    const parsed = parsePosCsv(rawText, label || "Uploaded Local Shop");
    appState.shop = parsed;
    appState.activeShopTab = "custom";
    initLeftoversFromShop(parsed);
    statusEl.style.color = "var(--sage)";
    statusEl.textContent = `Loaded ${parsed.skus.length} SKUs (${parsed.rows.length} rows) locally — 0 bytes uploaded.`;
    renderShopCards();
    recomputeAndRenderAll();
    showToast("Custom POS CSV trained locally!");
  } catch (err) {
    statusEl.style.color = "var(--crimson)";
    statusEl.textContent = err.message || "Could not parse CSV.";
  }
}

function wireEvents() {
  $("btn-currency").addEventListener("click", () => {
    appState.currency = appState.currency === "USD" ? "IDR" : "USD";
    $("btn-currency").textContent = appState.currency === "USD" ? "USD $" : "IDR Rp";
    recomputeAndRenderAll();
  });

  $("btn-hero-upload").addEventListener("click", () => {
    $("csv-studio").classList.add("open");
    $("shops").scrollIntoView({ behavior: "smooth" });
  });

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
      $("csv-status").style.color = "var(--crimson)";
      $("csv-status").textContent = "File exceeds 5 MB safety limit.";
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
    handleCsvInput(SAMPLE_CSV_TEMPLATE, "Sample Neighborhood Bakery CSV");
  });

  $("btn-download-template-csv").addEventListener("click", () => {
    downloadBlob(new Blob([SAMPLE_CSV_TEMPLATE], { type: "text/csv;charset=utf-8" }), "takar-pos-template.csv");
    showToast("Downloaded template CSV");
  });

  $("btn-run-csv").addEventListener("click", () => {
    handleCsvInput($("csv-paste-input").value, "My Local Shop CSV");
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
      showToast("Rescue broadcast copied!");
    } catch (_) {
      $("rescue-whatsapp").select();
      document.execCommand("copy");
      showToast("Rescue broadcast copied!");
    }
  });

  $("btn-download-poster").addEventListener("click", () => {
    const canvas = $("rescue-poster-canvas");
    canvas.toBlob((blob) => {
      if (!blob) return;
      const slug = appState.shop.id || "local-shop";
      downloadBlob(blob, `takar-rescue-poster-${slug}.png`);
      showToast("Downloaded 1080×1350 Rescue Poster (.png)");
    }, "image/png");
  });

  $("btn-export-prep-csv").addEventListener("click", () => {
    if (!appState.lastForecast) return;
    const csv = exportPrepSheetCsv(appState.lastForecast);
    downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), `takar-prep-sheet-${appState.shop.id}.csv`);
    showToast("Exported formula-safe Morning Prep Sheet (.csv)");
  });

  $("btn-download-audit-json").addEventListener("click", () => {
    const payload = {
      generatedBy: "Takar v1.0.0 (100% client-side, 0 bytes uploaded)",
      shop: appState.shop.name,
      forecast: appState.lastForecast,
      margins: appState.lastMargins,
      rescue: appState.lastRescue
    };
    downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }), `takar-shop-audit-${appState.shop.id}.json`);
    showToast("Exported full shop audit (.json)");
  });

  // First-visit walkthrough modal (single Guide button in header, auto-opens cleanly on first visit)
  const guideBackdrop = $("guide-backdrop");
  const openGuide = () => guideBackdrop.classList.add("open");
  const closeGuide = () => {
    guideBackdrop.classList.remove("open");
    try { localStorage.setItem("takar_guide_seen_v1", "1"); } catch (_) {}
  };
  $("btn-guide").addEventListener("click", openGuide);
  $("btn-guide-close").addEventListener("click", closeGuide);
  guideBackdrop.addEventListener("click", (e) => {
    if (e.target === guideBackdrop) closeGuide();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && guideBackdrop.classList.contains("open")) closeGuide();
  });

  try {
    const skipGuide = new URLSearchParams(window.location.search).get("noguide") === "1";
    if (!skipGuide && !localStorage.getItem("takar_guide_seen_v1")) {
      setTimeout(openGuide, 320);
    }
  } catch (_) {}

  // Scroll reveal animation
  if ("IntersectionObserver" in window) {
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) entry.target.classList.add("visible");
        }
      },
      { threshold: 0.08 }
    );
    document.querySelectorAll(".section").forEach((s) => obs.observe(s));
  } else {
    document.querySelectorAll(".section").forEach((s) => s.classList.add("visible"));
  }
}

// Offline PWA Service Worker registration
if ("serviceWorker" in navigator && window.location.protocol !== "file:") {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

// Optional URL state hydration (for direct shareable links to a shop/commission scenario)
try {
  const sp = new URLSearchParams(window.location.search);
  const qShop = sp.get("shop");
  if (qShop && SHOP_PRESETS.some((p) => p.id === qShop)) {
    appState.activeShopTab = qShop;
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
  if (sp.get("csv") === "1") {
    $("csv-studio").classList.add("open");
  }
  $("rng-commission").value = String(appState.commissionPct);
  $("rng-inflation").value = String(appState.inflationPct);
} catch (_) {}

// Init
initLeftoversFromShop(appState.shop);
renderShopCards();
renderSegmentedControls();
wireEvents();
recomputeAndRenderAll();

// Ensure deep-linked sections (#prep-desk, #margin-xray, #surplus-rescue, #evidence) reveal & align cleanly
if (window.location.hash) {
  const target = document.getElementById(window.location.hash.slice(1));
  if (target) {
    document.querySelectorAll(".section").forEach((s) => s.classList.add("visible"));
    requestAnimationFrame(() => {
      target.scrollIntoView({ behavior: "instant", block: "start" });
    });
  }
}
