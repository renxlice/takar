/**
 * Takar Closing-Hour Zero-Waste Rescue Poster Generator (1080x1350 PNG, 100% Client-Side)
 * Generates a print/Instagram/WhatsApp-ready local neighborhood flash-rescue poster
 * with subtle Indonesian Batik Kawung geometry and a deterministic pickup verification badge.
 */

function drawKawungAccent(ctx, cx, cy, radius, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  for (let a = 0; a < 4; a++) {
    const angle = (a * Math.PI) / 2 + Math.PI / 4;
    const x = cx + Math.cos(angle) * radius * 0.62;
    const y = cy + Math.sin(angle) * radius * 0.62;
    ctx.beginPath();
    ctx.ellipse(x, y, radius * 0.56, radius * 0.34, angle, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.14, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function drawDeterministicPickupCode(ctx, x, y, size, seedText) {
  const cells = 15;
  const cell = size / cells;
  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  ctx.fillStyle = "#FFFDF9";
  ctx.fillRect(x - 10, y - 10, size + 20, size + 20);
  ctx.strokeStyle = "#D8CFC0";
  ctx.lineWidth = 2;
  ctx.strokeRect(x - 10, y - 10, size + 20, size + 20);

  const drawFinder = (gx, gy) => {
    ctx.fillStyle = "#1A1614";
    ctx.fillRect(x + gx * cell, y + gy * cell, 4 * cell, 4 * cell);
    ctx.fillStyle = "#FFFDF9";
    ctx.fillRect(x + (gx + 0.8) * cell, y + (gy + 0.8) * cell, 2.4 * cell, 2.4 * cell);
    ctx.fillStyle = "#B84A24";
    ctx.fillRect(x + (gx + 1.4) * cell, y + (gy + 1.4) * cell, 1.2 * cell, 1.2 * cell);
  };

  drawFinder(0, 0);
  drawFinder(cells - 4, 0);
  drawFinder(0, cells - 4);

  ctx.fillStyle = "#1A1614";
  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < cells; c++) {
      const inFinder = (r < 5 && c < 5) || (r < 5 && c >= cells - 5) || (r >= cells - 5 && c < 5);
      if (inFinder) continue;
      hash ^= (r * 31 + c * 17 + 13);
      hash = Math.imul(hash, 16777619);
      if ((hash >>> 0) % 2 === 0) {
        ctx.fillRect(x + c * cell + 0.5, y + r * cell + 0.5, cell - 1, cell - 1);
      }
    }
  }
}

export function renderRescuePosterCanvas(canvas, rescuePlan, currencyMode = "USD", fxIdr = 15800) {
  const W = 1080;
  const H = 1350;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  const fmt = (usd) =>
    currencyMode === "IDR"
      ? `Rp ${Math.round(usd * fxIdr).toLocaleString("id-ID")}`
      : `$${usd.toFixed(2)}`;

  // 1. Warm Stone-Paper Editorial Canvas
  ctx.fillStyle = "#F6F2EA";
  ctx.fillRect(0, 0, W, H);

  // Subtle Batik Kawung geometric heritage corner pattern
  for (let gx = 920; gx <= 1060; gx += 70) {
    for (let gy = 40; gy <= 200; gy += 70) {
      drawKawungAccent(ctx, gx, gy, 30, "rgba(184, 74, 36, 0.14)");
    }
  }

  // Outer artisan frame rule
  ctx.strokeStyle = "#D4C9B6";
  ctx.lineWidth = 3;
  ctx.strokeRect(42, 42, W - 84, H - 84);

  // Top dark header strip
  ctx.fillStyle = "#1A1614";
  ctx.fillRect(72, 76, W - 144, 62);
  ctx.fillStyle = "#F6F2EA";
  ctx.font = "700 22px 'JetBrains Mono', ui-monospace, monospace";
  ctx.fillText("CLOSING-HOUR FRESH RESCUE · ZERO APP FEES", 104, 115);

  // Shop name & bold headline
  ctx.fillStyle = "#B84A24";
  ctx.font = "700 26px 'Plus Jakarta Sans', system-ui, sans-serif";
  ctx.fillText(String(rescuePlan.shopName || "Local Shop").toUpperCase(), 74, 210);

  ctx.fillStyle = "#1A1614";
  ctx.font = "700 72px Georgia, 'Times New Roman', serif";
  ctx.fillText("Fresh Today.", 72, 294);
  ctx.fillText(`Save ${rescuePlan.discountPct}% Tonight.`, 72, 376);

  // Pickup window pill
  ctx.fillStyle = "#245943";
  ctx.fillRect(72, 412, 480, 56);
  ctx.fillStyle = "#FFFDF9";
  ctx.font = "700 23px 'Plus Jakarta Sans', system-ui, sans-serif";
  ctx.fillText(`DIRECT PICKUP: ${rescuePlan.pickupWindow}`, 98, 448);

  // Itemized rescue menu card
  const cardTop = 508;
  const cardH = 486;
  ctx.fillStyle = "#FFFDF9";
  ctx.fillRect(72, cardTop, W - 144, cardH);
  ctx.strokeStyle = "#DFD7C8";
  ctx.lineWidth = 2;
  ctx.strokeRect(72, cardTop, W - 144, cardH);

  ctx.fillStyle = "#615A54";
  ctx.font = "700 18px 'JetBrains Mono', ui-monospace, monospace";
  ctx.fillText("TONIGHT'S LIMITED FRESH BATCH", 112, cardTop + 52);

  const lines = (rescuePlan.lines || []).slice(0, 5);
  let y = cardTop + 114;
  if (lines.length === 0) {
    ctx.fillStyle = "#615A54";
    ctx.font = "500 28px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText("Add unsold counts on the left to build tonight's list.", 112, y + 80);
  }
  for (const line of lines) {
    ctx.fillStyle = "#1A1614";
    ctx.font = "700 30px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText(`${line.qty}×  ${line.name.slice(0, 30)}`, 112, y);

    // Rescue price on right
    const priceStr = fmt(line.rescuePrice);
    ctx.textAlign = "right";
    ctx.fillStyle = "#245943";
    ctx.font = "700 32px 'JetBrains Mono', ui-monospace, monospace";
    ctx.fillText(priceStr, W - 112, y);

    // Old retail price struck through
    const oldStr = fmt(line.retailPrice);
    ctx.fillStyle = "#8C837A";
    ctx.font = "500 21px 'JetBrains Mono', ui-monospace, monospace";
    ctx.fillText(`was ${oldStr}`, W - 112, y + 29);

    ctx.textAlign = "left";
    ctx.strokeStyle = "#EDE6DA";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(112, y + 48);
    ctx.lineTo(W - 112, y + 48);
    ctx.stroke();
    y += 88;
  }

  // Bottom community impact & direct pickup pass
  const footY = 1044;
  ctx.fillStyle = "#1A1614";
  ctx.font = "700 24px 'Plus Jakarta Sans', system-ui, sans-serif";
  ctx.fillText("Community Zero-Waste Impact Tonight", 74, footY + 34);

  ctx.fillStyle = "#245943";
  ctx.font = "700 44px 'JetBrains Mono', ui-monospace, monospace";
  ctx.fillText(`${rescuePlan.totalFoodKg.toFixed(1)} kg food`, 74, footY + 96);

  ctx.fillStyle = "#615A54";
  ctx.font = "600 24px 'Plus Jakarta Sans', system-ui, sans-serif";
  ctx.fillText(`≈ ${rescuePlan.co2SavedKg.toFixed(1)} kg CO₂e kept out of landfill`, 74, footY + 138);
  ctx.fillText("100% goes to your neighborhood shop · Zero delivery fees", 74, footY + 178);

  ctx.fillStyle = "#8C837A";
  ctx.font = "600 18px 'JetBrains Mono', ui-monospace, monospace";
  ctx.fillText("GENERATED LOCALLY BY TAKAR · MEASURE JUST RIGHT", 74, H - 68);

  // Deterministic pickup pass matrix on bottom-right
  drawDeterministicPickupCode(
    ctx,
    W - 260,
    footY + 6,
    176,
    `${rescuePlan.shopName}|${rescuePlan.totalUnits}|${rescuePlan.totalRescueCash}`
  );
  ctx.fillStyle = "#615A54";
  ctx.font = "600 15px 'JetBrains Mono', ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.fillText("DIRECT PICKUP PASS", W - 172, footY + 214);
  ctx.textAlign = "left";
}
