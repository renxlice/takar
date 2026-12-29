/**
 * Takar Interactive 3D Bakery Batch Counter (True 3D Perspective Projection Engine)
 * Zero external CDN dependencies — runs at 60 FPS offline across desktop & mobile (360px+).
 * Features:
 * - True 3D camera projection (yaw/pitch orbit via mouse drag or touch swipe + subtle idle breathe)
 * - Painter's-algorithm depth-sorted 3D extruded pastry/batch blocks sitting on a calibrated oak counter
 * - Solid optimal Takar Q* blocks (warm honey-amber or sage) vs translucent wireframe prevented-waste caps
 * - Interactive hover/tap hit-testing with crisp live SKU inspection readout
 * - Automatic ResizeObserver & self-healing canvas recovery
 */

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function project3D(x, y, z, yaw, pitch, cx, cy, focal, camDist) {
  const cyaw = Math.cos(yaw);
  const syaw = Math.sin(yaw);
  const cpitch = Math.cos(pitch);
  const spitch = Math.sin(pitch);

  // Rotate around Y (yaw)
  const rx = x * cyaw - z * syaw;
  const rz1 = x * syaw + z * cyaw;
  // Rotate around X (pitch)
  const ry = y * cpitch - rz1 * spitch;
  const rz = y * spitch + rz1 * cpitch;

  const depth = camDist + rz;
  const scale = focal / Math.max(80, depth);
  return {
    sx: cx + rx * scale,
    sy: cy - ry * scale,
    depth,
    scale,
  };
}

function drawQuad(ctx, pts, fill, stroke, lineWidth = 1, dashed = false) {
  ctx.beginPath();
  ctx.moveTo(pts[0].sx, pts[0].sy);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].sx, pts[i].sy);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.save();
    if (dashed) ctx.setLineDash([4, 3]);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
    ctx.restore();
  }
}

export class ShelfVisualizer3D {
  constructor(canvas, onHoverChange = null) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext("2d") : null;
    this.onHoverChange = onHoverChange;
    this.items = [];
    this.hoveredIdx = -1;
    this.hitZones = [];

    // Camera orbit angles (radians)
    this.yaw = -0.34;
    this.pitch = 0.44;
    this.targetYaw = -0.34;
    this.targetPitch = 0.44;
    this.isDragging = false;
    this.dragStartX = 0;
    this.dragStartY = 0;
    this.dragYawStart = 0;
    this.dragPitchStart = 0;
    this.rafId = null;
    this._drawScheduled = false;
    this._lastW = 0;
    this._lastH = 0;
    this.currencyMode = "USD";
    this.fxIdr = 15800;

    if (canvas && typeof window !== "undefined") {
      this._bindInteractions();
      this._onResize = () => this._scheduleDraw();
      window.addEventListener("resize", this._onResize);
      if (typeof ResizeObserver !== "undefined") {
        this._ro = new ResizeObserver((entries) => {
          const cr = entries[0] && entries[0].contentRect;
          const nw = cr ? Math.floor(cr.width) : 0;
          const nh = cr ? Math.floor(cr.height) : 0;
          if (nw !== this._lastW || nh !== this._lastH) {
            this._scheduleDraw();
          }
        });
        this._ro.observe(canvas);
      }
    }
  }

  _scheduleDraw() {
    if (this.rafId || this._drawScheduled) return;
    this._drawScheduled = true;
    requestAnimationFrame(() => {
      this._drawScheduled = false;
      this.drawFrame();
    });
  }

  _bindInteractions() {
    const c = this.canvas;
    const getPos = (e) => {
      const r = c.getBoundingClientRect();
      const pt = e.touches && e.touches[0] ? e.touches[0] : e;
      return { x: pt.clientX - r.left, y: pt.clientY - r.top };
    };

    const down = (e) => {
      const p = getPos(e);
      this.isDragging = true;
      this.dragStartX = p.x;
      this.dragStartY = p.y;
      this.dragYawStart = this.targetYaw;
      this.dragPitchStart = this.targetPitch;
      c.style.cursor = "grabbing";
    };

    const move = (e) => {
      const r = c.getBoundingClientRect();
      const pt = e.touches && e.touches[0] ? e.touches[0] : e;
      const p = { x: pt.clientX - r.left, y: pt.clientY - r.top };
      if (this.isDragging) {
        const dx = p.x - this.dragStartX;
        const dy = p.y - this.dragStartY;
        this.targetYaw = clamp(this.dragYawStart + dx * 0.008, -0.95, 0.95);
        this.targetPitch = clamp(this.dragPitchStart + dy * 0.005, 0.18, 0.78);
        this.startLoop();
        return;
      }
      // Ignore pointer moves outside canvas bounds
      if (p.x < 0 || p.y < 0 || p.x > r.width || p.y > r.height) {
        if (this.hoveredIdx !== -1) {
          this.hoveredIdx = -1;
          c.style.cursor = "grab";
          if (typeof this.onHoverChange === "function") this.onHoverChange(null);
          this._scheduleDraw();
        }
        return;
      }
      // Hit-test hovered column for interactive canvas readout
      let hit = -1;
      for (let i = this.hitZones.length - 1; i >= 0; i--) {
        const z = this.hitZones[i];
        if (p.x >= z.x0 && p.x <= z.x1 && p.y >= z.y0 && p.y <= z.y1) {
          hit = z.idx;
          break;
        }
      }
      if (hit !== this.hoveredIdx) {
        this.hoveredIdx = hit;
        c.style.cursor = hit >= 0 ? "pointer" : "grab";
        if (typeof this.onHoverChange === "function") {
          this.onHoverChange(hit >= 0 ? this.items[hit] : null);
        }
        this._scheduleDraw();
      }
    };

    const up = () => {
      this.isDragging = false;
      c.style.cursor = this.hoveredIdx >= 0 ? "pointer" : "grab";
    };

    const leave = () => {
      this.isDragging = false;
      if (this.hoveredIdx !== -1) {
        this.hoveredIdx = -1;
        if (typeof this.onHoverChange === "function") this.onHoverChange(null);
        this._scheduleDraw();
      }
    };

    c.style.cursor = "grab";
    c.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    c.addEventListener("pointerleave", leave);

    this._unbind = () => {
      c.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      c.removeEventListener("pointerleave", leave);
    };
  }

  resetView() {
    this.targetYaw = -0.34;
    this.targetPitch = 0.44;
    this.startLoop();
  }

  setExternalHighlight(idx) {
    const next = Number.isInteger(idx) ? idx : -1;
    if (next !== this.hoveredIdx) {
      this.hoveredIdx = next;
      this._scheduleDraw();
    }
  }

  setCurrency(mode, fxIdr = 15800) {
    this.currencyMode = mode === "IDR" ? "IDR" : "USD";
    this.fxIdr = fxIdr;
    this.drawFrame();
  }

  update(forecasts) {
    const incoming = (forecasts || []).slice(0, 6).map((f) => ({
      id: f.skuId || f.id,
      name: f.name,
      category: f.category,
      optimalQ: f.optimalQ,
      historicQ: f.avgHistoricPrep,
      muTomorrow: f.muTomorrow,
      sigmaHat: f.sigmaHat,
      avoided: f.avoidedWasteUnits,
      criticalRatio: f.criticalRatio,
      projectedProfit: f.projectedProfit,
    }));

    if (this.items.length !== incoming.length) {
      this.items = incoming.map((it) => ({
        ...it,
        animOpt: Math.max(4, it.optimalQ * 0.45),
        animHist: Math.max(4, it.historicQ * 0.45),
      }));
    } else {
      for (let i = 0; i < incoming.length; i++) {
        Object.assign(this.items[i], incoming[i]);
      }
    }
    this.startLoop();
  }

  startLoop() {
    if (this.rafId) return;
    const step = () => {
      let moving = false;
      const dy = this.targetYaw - this.yaw;
      const dp = this.targetPitch - this.pitch;
      if (Math.abs(dy) > 0.002 || Math.abs(dp) > 0.002) {
        this.yaw += dy * 0.16;
        this.pitch += dp * 0.16;
        moving = true;
      } else {
        this.yaw = this.targetYaw;
        this.pitch = this.targetPitch;
      }

      for (const it of this.items) {
        const dOpt = it.optimalQ - it.animOpt;
        const dHist = it.historicQ - it.animHist;
        if (Math.abs(dOpt) > 0.12 || Math.abs(dHist) > 0.12) {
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

  _drawBox3D(ctx, cx3, y0, y1, cz3, halfX, halfZ, colors, proj, dashed = false) {
    if (y1 <= y0 + 0.5) return null;
    const corners = [
      { x: cx3 - halfX, y: y0, z: cz3 - halfZ }, // 0: b-l-f
      { x: cx3 + halfX, y: y0, z: cz3 - halfZ }, // 1: b-r-f
      { x: cx3 + halfX, y: y0, z: cz3 + halfZ }, // 2: b-r-b
      { x: cx3 - halfX, y: y0, z: cz3 + halfZ }, // 3: b-l-b
      { x: cx3 - halfX, y: y1, z: cz3 - halfZ }, // 4: t-l-f
      { x: cx3 + halfX, y: y1, z: cz3 - halfZ }, // 5: t-r-f
      { x: cx3 + halfX, y: y1, z: cz3 + halfZ }, // 6: t-r-b
      { x: cx3 - halfX, y: y1, z: cz3 + halfZ }, // 7: t-l-b
    ].map((p) => proj(p.x, p.y, p.z));

    const faces = [
      { idx: [0, 1, 5, 4], fill: colors.front, stroke: colors.stroke }, // front (-z)
      { idx: [2, 3, 7, 6], fill: colors.back, stroke: colors.stroke },  // back (+z)
      { idx: [3, 0, 4, 7], fill: colors.left, stroke: colors.stroke },  // left (-x)
      { idx: [1, 2, 6, 5], fill: colors.right, stroke: colors.stroke }, // right (+x)
      { idx: [4, 5, 6, 7], fill: colors.top, stroke: colors.topStroke || colors.stroke }, // top (+y)
    ];

    // Sort back-to-front by average Z depth
    faces.sort((a, b) => {
      const da = a.idx.reduce((s, i) => s + corners[i].depth, 0) / 4;
      const db = b.idx.reduce((s, i) => s + corners[i].depth, 0) / 4;
      return db - da;
    });

    for (const f of faces) {
      const pts = f.idx.map((i) => corners[i]);
      drawQuad(ctx, pts, f.fill, f.stroke, dashed ? 1.25 : 0.85, dashed);
    }

    const xs = corners.map((c) => c.sx);
    const ys = corners.map((c) => c.sy);
    return {
      x0: Math.min(...xs),
      x1: Math.max(...xs),
      y0: Math.min(...ys),
      y1: Math.max(...ys),
      topCenter: proj(cx3, y1, cz3),
      baseCenter: proj(cx3, y0, cz3),
    };
  }

  drawFrame() {
    const canvas = this.canvas;
    const ctx = this.ctx;
    if (!canvas || !ctx) return;

    const rect = canvas.getBoundingClientRect();
    const w = Math.max(280, Math.floor(rect.width || 640));
    const h = Math.max(260, Math.floor(rect.height || 340));
    this._lastW = w;
    this._lastH = h;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    // Calm dark espresso studio stage (no neon/purple glow — pure architectural depth)
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, "#1c1916");
    bgGrad.addColorStop(1, "#141210");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Signature brass scale calibration ticks along top edge (quiet hairline)
    ctx.strokeStyle = "rgba(217, 138, 54, 0.22)";
    ctx.lineWidth = 1;
    for (let x = 24; x <= w - 24; x += 16) {
      const major = (x - 24) % 80 === 0;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, major ? 9 : 4);
      ctx.stroke();
    }

    const items = this.items;
    if (!items.length) {
      ctx.restore();
      return;
    }

    const focal = Math.min(w * 0.92, 620);
    const camDist = 470;
    const cx = w * 0.5;
    const cy = h * 0.62;
    const proj = (x, y, z) => project3D(x, y, z, this.yaw, this.pitch, cx, cy, focal, camDist);

    const n = items.length;
    const spread = Math.min(340, w * 0.58);
    const stepX = n > 1 ? spread / (n - 1) : 0;
    const halfX = clamp((spread / Math.max(2, n)) * 0.3, 16, 26);
    const halfZ = halfX * 0.85;
    const deckHalfX = spread * 0.5 + halfX + 34;
    const deckHalfZ = 62;

    // 3D Wooden Counter Deck (top + front thickness)
    this._drawBox3D(
      ctx,
      0,
      -14,
      0,
      0,
      deckHalfX,
      deckHalfZ,
      {
        top: "#28231e",
        front: "#211d18",
        back: "#1b1714",
        left: "#241f1a",
        right: "#1d1915",
        stroke: "rgba(239, 233, 222, 0.09)",
        topStroke: "rgba(217, 138, 54, 0.22)",
      },
      proj,
      false
    );

    // Subtle brass measurement rail on counter deck
    const railA = proj(-deckHalfX + 12, 0.5, -deckHalfZ + 8);
    const railB = proj(deckHalfX - 12, 0.5, -deckHalfZ + 8);
    ctx.beginPath();
    ctx.moveTo(railA.sx, railA.sy);
    ctx.lineTo(railB.sx, railB.sy);
    ctx.strokeStyle = "rgba(217, 138, 54, 0.45)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const maxVal = Math.max(20, ...items.map((it) => Math.max(it.animOpt, it.animHist, it.muTomorrow)));
    const maxWorldH = 152;

    // Compute world positions and sort columns back-to-front by projected center depth
    const order = items.map((it, idx) => {
      const wx = n > 1 ? -spread / 2 + idx * stepX : 0;
      const centerP = proj(wx, 0, 0);
      return { it, idx, wx, depth: centerP.depth };
    });
    order.sort((a, b) => b.depth - a.depth);

    this.hitZones = [];

    for (const entry of order) {
      const { it, idx, wx } = entry;
      const isHovered = idx === this.hoveredIdx;
      const optH = Math.max(12, (it.animOpt / maxVal) * maxWorldH);
      const histH = Math.max(12, (it.animHist / maxVal) * maxWorldH);

      // Soft ambient shadow footprint on the counter
      const shPts = [
        proj(wx - halfX * 1.15, 0.2, -halfZ * 1.15),
        proj(wx + halfX * 1.15, 0.2, -halfZ * 1.15),
        proj(wx + halfX * 1.15, 0.2, halfZ * 1.15),
        proj(wx - halfX * 1.15, 0.2, halfZ * 1.15),
      ];
      drawQuad(ctx, shPts, "rgba(0, 0, 0, 0.34)", null);

      // Solid 3D Takar Optimal Batch Q* tower
      const isSurge = it.optimalQ > it.historicQ;
      const solidColors = isSurge
        ? {
            top: isHovered ? "#f0a44f" : "#df913b",
            front: isHovered ? "#c87826" : "#b96e21",
            left: "#a5601a",
            right: "#874d14",
            back: "#784410",
            stroke: "rgba(255, 244, 230, 0.14)",
            topStroke: "rgba(255, 244, 230, 0.28)",
          }
        : {
            top: isHovered ? "#63d29b" : "#4cc38a",
            front: isHovered ? "#3da975" : "#349466",
            left: "#2c7f57",
            right: "#246a49",
            back: "#1d573b",
            stroke: "rgba(239, 233, 222, 0.14)",
            topStroke: "rgba(239, 233, 222, 0.28)",
          };

      const solidBounds = this._drawBox3D(ctx, wx, 0, optH, 0, halfX, halfZ, solidColors, proj, false);

      // Wireframe Prevented Over-Prep Waste Cap above Q*
      let capBounds = null;
      if (histH > optH + 3) {
        capBounds = this._drawBox3D(
          ctx,
          wx,
          optH,
          histH,
          0,
          halfX,
          halfZ,
          {
            top: "rgba(229, 83, 75, 0.14)",
            front: "rgba(229, 83, 75, 0.08)",
            left: "rgba(229, 83, 75, 0.06)",
            right: "rgba(229, 83, 75, 0.11)",
            back: "rgba(229, 83, 75, 0.05)",
            stroke: "rgba(229, 83, 75, 0.56)",
          },
          proj,
          true
        );
      }

      const topY = capBounds ? capBounds.y0 : (solidBounds ? solidBounds.y0 : cy - 80);
      const topCenter = capBounds ? capBounds.topCenter : solidBounds.topCenter;
      const baseFront = proj(wx, -16, -deckHalfZ - 14);

      if (solidBounds) {
        this.hitZones.push({
          idx,
          x0: Math.min(solidBounds.x0, capBounds ? capBounds.x0 : solidBounds.x0) - 8,
          x1: Math.max(solidBounds.x1, capBounds ? capBounds.x1 : solidBounds.x1) + 8,
          y0: Math.max(24, topY - 34),
          y1: Math.min(h - 10, baseFront.sy + 18),
        });
      }

      // Crisp tabular value above each 3D column (strictly below top legend)
      const labelY = Math.max(46, topY - 14);
      ctx.textAlign = "center";
      ctx.font = "500 12px 'JetBrains Mono', ui-monospace, monospace";
      ctx.fillStyle = isHovered ? "#ffffff" : "#efe9de";
      ctx.fillText(`${Math.round(it.animOpt)}`, topCenter.sx, labelY);

      if (it.avoided > 0) {
        ctx.font = "400 10.5px 'JetBrains Mono', ui-monospace, monospace";
        ctx.fillStyle = "#e5807a";
        ctx.fillText(`-${it.avoided} saved`, topCenter.sx, labelY + 13);
      } else if (isSurge) {
        ctx.font = "400 10.5px 'JetBrains Mono', ui-monospace, monospace";
        ctx.fillStyle = "#e8a457";
        ctx.fillText(`+${it.optimalQ - it.historicQ} rush`, topCenter.sx, labelY + 13);
      }

      // Clean evenly-slotted SKU caption along bottom footer band (never collides with prisms OR adjacent labels)
      const slotW = (w - 32) / Math.max(1, n);
      const labelX = 16 + slotW * (idx + 0.5);
      const labelBaseY = h - 14;
      const maxLabelW = Math.max(56, slotW - 14);
      ctx.font = w < 440 ? "400 10px -apple-system, BlinkMacSystemFont, sans-serif" : "400 11.5px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillStyle = isHovered ? "#efe9de" : "#aba396";
      let skuLbl = it.name;
      if (ctx.measureText(skuLbl).width > maxLabelW) {
        while (skuLbl.length > 4 && ctx.measureText(`${skuLbl}…`).width > maxLabelW) {
          skuLbl = skuLbl.slice(0, -1).trimEnd();
        }
        skuLbl = `${skuLbl}…`;
      }
      ctx.fillText(skuLbl, labelX, labelBaseY);
    }

    // Quiet single-line top bar: switches cleanly to full-width SKU inspector on hover (zero text overlap at any width)
    const hov = this.hoveredIdx >= 0 ? items[this.hoveredIdx] : null;
    if (hov) {
      const isHovSurge = hov.optimalQ > hov.historicQ;
      const statsText = `Q* ${hov.optimalQ} · exp ${hov.muTomorrow} · CR ${hov.criticalRatio}%`;
      ctx.font = "500 11px 'JetBrains Mono', ui-monospace, monospace";
      const statsW = ctx.measureText(statsText).width;

      // Subtle active indicator dot + truncated SKU name constrained strictly away from right-hand stats
      ctx.fillStyle = isHovSurge ? "#df913b" : "#4cc38a";
      ctx.fillRect(16, 18, 8, 8);

      const maxNameW = Math.max(48, w - 52 - statsW);
      ctx.textAlign = "left";
      ctx.font = "500 11.5px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillStyle = "#efe9de";
      let nameLbl = String(hov.name || "");
      if (ctx.measureText(nameLbl).width > maxNameW) {
        while (nameLbl.length > 3 && ctx.measureText(`${nameLbl}…`).width > maxNameW) {
          nameLbl = nameLbl.slice(0, -1).trimEnd();
        }
        nameLbl = `${nameLbl}…`;
      }
      ctx.fillText(nameLbl, 30, 26);

      ctx.textAlign = "right";
      ctx.font = "500 11px 'JetBrains Mono', ui-monospace, monospace";
      ctx.fillStyle = "#aba396";
      ctx.fillText(statsText, w - 16, 26);
    } else {
      ctx.textAlign = "left";
      ctx.font = "400 11.5px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillStyle = "#4cc38a";
      ctx.fillRect(16, 18, 8, 8);
      ctx.fillStyle = "#aba396";
      ctx.fillText("Optimal batch Q*", 30, 26);

      const optEnd = 30 + ctx.measureText("Optimal batch Q*").width;
      const dashX = Math.round(optEnd + 16);
      ctx.strokeStyle = "rgba(229, 83, 75, 0.72)";
      ctx.setLineDash([3, 2]);
      ctx.strokeRect(dashX, 18, 8, 8);
      ctx.setLineDash([]);
      ctx.fillStyle = "#aba396";
      ctx.fillText("Prevented over-prep", dashX + 14, 26);

      const legendRight = dashX + 14 + ctx.measureText("Prevented over-prep").width;
      const hintText = "Drag to orbit 3D counter";
      ctx.font = "400 11px 'JetBrains Mono', ui-monospace, monospace";
      const hintW = ctx.measureText(hintText).width;
      if (w - 16 - hintW > legendRight + 20) {
        ctx.textAlign = "right";
        ctx.fillStyle = "#857d71";
        ctx.fillText(hintText, w - 16, 26);
      }
    }

    ctx.restore();
  }

  destroy() {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (typeof window !== "undefined" && this._onResize) {
      window.removeEventListener("resize", this._onResize);
    }
    if (this._ro) this._ro.disconnect();
    if (this._unbind) this._unbind();
  }
}
