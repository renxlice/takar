/**
 * Takar Isometric 3D Batch & Shelf Counter Visualizer (Zero External Dependencies)
 * Renders tactile 3D isometric batch towers per SKU comparing:
 * - Takar Optimal Batch Q* (solid terracotta/sage extruded 3D prism)
 * - Avoided Over-Prep Waste vs. Owner's Usual Gut-Feel Batch (wireframe/ghosted crimson cap above Q*)
 * Smoothly spring-interpolates height changes at 60 FPS when Weather, Day, or Event changes.
 */

export class ShelfVisualizer3D {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.targetItems = [];
    this.displayItems = [];
    this.rafId = null;
    this.currencyMode = "USD";
    this.fxIdr = 15800;
    this.onResize = () => this.drawFrame();
    if (typeof window !== "undefined") {
      window.addEventListener("resize", this.onResize);
    }
  }

  setCurrency(mode, fxIdr = 15800) {
    this.currencyMode = mode === "IDR" ? "IDR" : "USD";
    this.fxIdr = fxIdr;
    this.drawFrame();
  }

  update(forecasts) {
    this.targetItems = (forecasts || []).slice(0, 6).map((f) => ({
      name: f.name,
      shortName: f.name.length > 18 ? `${f.name.slice(0, 17)}…` : f.name,
      optimalQ: f.optimalQ,
      historicQ: f.avgHistoricPrep,
      muTomorrow: f.muTomorrow,
      avoided: f.avoidedWasteUnits,
      profit: f.projectedProfit
    }));

    if (this.displayItems.length !== this.targetItems.length) {
      this.displayItems = this.targetItems.map((it) => ({
        ...it,
        animOpt: Math.max(4, it.optimalQ * 0.4),
        animHist: Math.max(4, it.historicQ * 0.4)
      }));
    } else {
      for (let i = 0; i < this.targetItems.length; i++) {
        this.displayItems[i].name = this.targetItems[i].name;
        this.displayItems[i].shortName = this.targetItems[i].shortName;
        this.displayItems[i].optimalQ = this.targetItems[i].optimalQ;
        this.displayItems[i].historicQ = this.targetItems[i].historicQ;
        this.displayItems[i].muTomorrow = this.targetItems[i].muTomorrow;
        this.displayItems[i].avoided = this.targetItems[i].avoided;
        this.displayItems[i].profit = this.targetItems[i].profit;
      }
    }
    this.startLoop();
  }

  startLoop() {
    if (this.rafId) return;
    const step = () => {
      let moving = false;
      for (const it of this.displayItems) {
        const dOpt = it.optimalQ - it.animOpt;
        const dHist = it.historicQ - it.animHist;
        if (Math.abs(dOpt) > 0.15 || Math.abs(dHist) > 0.15) {
          it.animOpt += dOpt * 0.18;
          it.animHist += dHist * 0.18;
          moving = true;
        } else {
          it.animOpt = it.optimalQ;
          it.animHist = it.historicQ;
        }
      }
      this.drawFrame();
      if (moving) {
        this.rafId = requestAnimationFrame(step);
      } else {
        this.rafId = null;
      }
    };
    this.rafId = requestAnimationFrame(step);
  }

  drawIsoPrism(ctx, cx, baseY, halfW, depthY, height, colors, dashed = false) {
    if (height <= 1) return;
    const topY = baseY - height;

    // Left lit face
    ctx.beginPath();
    ctx.moveTo(cx - halfW, baseY - depthY);
    ctx.lineTo(cx, baseY);
    ctx.lineTo(cx, topY);
    ctx.lineTo(cx - halfW, topY - depthY);
    ctx.closePath();
    ctx.fillStyle = colors.left;
    ctx.fill();
    if (dashed) {
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = colors.stroke;
      ctx.lineWidth = 1.25;
      ctx.stroke();
      ctx.restore();
    }

    // Right shaded face
    ctx.beginPath();
    ctx.moveTo(cx, baseY);
    ctx.lineTo(cx + halfW, baseY - depthY);
    ctx.lineTo(cx + halfW, topY - depthY);
    ctx.lineTo(cx, topY);
    ctx.closePath();
    ctx.fillStyle = colors.right;
    ctx.fill();
    if (dashed) {
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = colors.stroke;
      ctx.lineWidth = 1.25;
      ctx.stroke();
      ctx.restore();
    }

    // Top diamond face
    ctx.beginPath();
    ctx.moveTo(cx, topY - depthY * 2);
    ctx.lineTo(cx + halfW, topY - depthY);
    ctx.lineTo(cx, topY);
    ctx.lineTo(cx - halfW, topY - depthY);
    ctx.closePath();
    ctx.fillStyle = colors.top;
    ctx.fill();
    if (dashed) {
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = colors.stroke;
      ctx.lineWidth = 1.25;
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.strokeStyle = "rgba(255,253,249,0.35)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  drawFrame() {
    const canvas = this.canvas;
    const ctx = this.ctx;
    if (!canvas || !ctx) return;

    const rect = canvas.getBoundingClientRect();
    const w = Math.max(280, Math.floor(rect.width || 560));
    const h = Math.max(220, Math.floor(rect.height || 260));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    // Warm stone studio backdrop with subtle architectural grid
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, "#FAF7F1");
    bgGrad.addColorStop(1, "#F1EAE0");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    const items = this.displayItems;
    if (!items.length) {
      ctx.restore();
      return;
    }

    // Isometric wooden counter stage plane
    const padX = w < 420 ? 18 : 30;
    const baseLineY = h - 40;
    ctx.beginPath();
    ctx.moveTo(padX, baseLineY - 22);
    ctx.lineTo(w - padX, baseLineY - 22);
    ctx.lineTo(w - padX + 12, baseLineY + 12);
    ctx.lineTo(padX - 12, baseLineY + 12);
    ctx.closePath();
    ctx.fillStyle = "#E7DEC9";
    ctx.fill();
    ctx.strokeStyle = "#D4C8B2";
    ctx.lineWidth = 1;
    ctx.stroke();

    // Subtle horizontal guide rules
    ctx.strokeStyle = "rgba(26, 22, 20, 0.06)";
    ctx.lineWidth = 1;
    for (let g = 1; g <= 3; g++) {
      const gy = baseLineY - 24 - g * ((h - 118) / 3.2);
      ctx.beginPath();
      ctx.moveTo(padX, gy);
      ctx.lineTo(w - padX, gy);
      ctx.stroke();
    }

    const maxVal = Math.max(
      20,
      ...items.map((it) => Math.max(it.animOpt, it.animHist, it.muTomorrow))
    );
    // Reserve clean headroom for top legend (32px) + 2-line Q* badge (30px) + diamond depth
    const count = items.length;
    const usableW = w - padX * 2;
    const colW = usableW / count;
    const halfW = Math.min(26, Math.max(14, colW * 0.25));
    const depthY = Math.round(halfW * 0.44);
    const maxBarH = Math.max(64, baseLineY - 4 - depthY * 2 - 74);

    items.forEach((it, idx) => {
      const cx = padX + colW * (idx + 0.5);
      const baseY = baseLineY - 4;
      const optH = Math.max(10, (it.animOpt / maxVal) * maxBarH);
      const histH = Math.max(10, (it.animHist / maxVal) * maxBarH);

      // Soft contact shadow on wooden counter
      ctx.beginPath();
      ctx.ellipse(cx + 3, baseY - depthY + 4, halfW * 1.12, depthY * 0.95, 0, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(26, 22, 20, 0.10)";
      ctx.fill();

      // Solid 3D Takar Optimal Batch Q* prism
      const isTrimmed = it.avoided > 0;
      const solidColors = isTrimmed
        ? { top: "#3A8764", left: "#2A6B4F", right: "#1E503B" }
        : { top: "#D9663B", left: "#B84A24", right: "#8F3618" };
      this.drawIsoPrism(ctx, cx, baseY, halfW, depthY, optH, solidColors, false);

      // Ghosted "Prevented Over-Prep Waste" cap when Takar trims excess gut-feel batch!
      if (histH > optH + 3) {
        const capH = histH - optH;
        this.drawIsoPrism(
          ctx,
          cx,
          baseY - optH,
          halfW,
          depthY,
          capH,
          {
            top: "rgba(180, 35, 24, 0.16)",
            left: "rgba(180, 35, 24, 0.11)",
            right: "rgba(180, 35, 24, 0.18)",
            stroke: "rgba(180, 35, 24, 0.58)"
          },
          true
        );
      }

      // Crisp batch value badge above bar (strictly below legend row)
      const topAnchor = Math.max(44, baseY - Math.max(optH, histH) - depthY * 2 - 18);
      ctx.textAlign = "center";
      ctx.font = "700 11.5px 'JetBrains Mono', ui-monospace, monospace";
      ctx.fillStyle = "#1A1614";
      ctx.fillText(`Q* ${Math.round(it.animOpt)}`, cx, topAnchor);

      if (it.avoided > 0) {
        ctx.font = "600 10px 'Plus Jakarta Sans', system-ui, sans-serif";
        ctx.fillStyle = "#B42318";
        ctx.fillText(`-${it.avoided} waste`, cx, topAnchor + 12);
      } else if (it.optimalQ > it.historicQ) {
        ctx.font = "600 10px 'Plus Jakarta Sans', system-ui, sans-serif";
        ctx.fillStyle = "#B84A24";
        ctx.fillText(`+${it.optimalQ - it.historicQ} rush`, cx, topAnchor + 12);
      }

      // Clean SKU label beneath shelf — pixel-measured truncation so adjacent labels never collide
      ctx.font = w < 440 ? "600 9.5px 'Plus Jakarta Sans', system-ui, sans-serif" : "600 10.5px 'Plus Jakarta Sans', system-ui, sans-serif";
      ctx.fillStyle = "#2E2825";
      const maxLabelW = Math.max(54, colW - 12);
      let label = it.name;
      if (ctx.measureText(label).width > maxLabelW) {
        while (label.length > 4 && ctx.measureText(`${label}…`).width > maxLabelW) {
          label = label.slice(0, -1).trimEnd();
        }
        label = `${label}…`;
      }
      ctx.fillText(label, cx, baseLineY + 26);
    });

    // Subtle legend top-left
    ctx.textAlign = "left";
    ctx.font = "600 10.5px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillStyle = "#245943";
    ctx.fillRect(14, 12, 9, 9);
    ctx.fillStyle = "#4A433E";
    ctx.fillText("Takar Optimal Prep (Q*)", 28, 20);

    ctx.strokeStyle = "#B42318";
    ctx.setLineDash([3, 2]);
    ctx.strokeRect(166, 12, 9, 9);
    ctx.setLineDash([]);
    ctx.fillStyle = "#4A433E";
    ctx.fillText("Prevented Over-Prep Waste", 180, 20);

    ctx.restore();
  }

  destroy() {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (typeof window !== "undefined") {
      window.removeEventListener("resize", this.onResize);
    }
  }
}
