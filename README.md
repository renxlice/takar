# Takar — Local Shop Prep, Delivery Margin & Surplus Rescue Copilot

![Takar Editorial Preview](./store-assets/takar-devpost-thumbnail-1200x800.png)

**Track:** Community and Social Good (*VentureForge: Winter Break Startup Challenge*)  
**Live App (0 bytes uploaded, zero sign-up):** `https://renxlice.github.io/takar/`  
**One-Page Business Brief (PDF):** `https://renxlice.github.io/takar/Takar-One-Page-Business-Brief.pdf`  
**License:** MIT

## Why Takar Exists
Independent neighborhood bakeries, cafés, campus kiosks, and corner markets survive on **2.8%–5% median net profit margins** (National Restaurant Association) while losing **8%–12% of purchased perishables** to daily prep guesswork (ReFED) and **15%–30% per order** to third-party delivery app commissions (DoorDash, Uber Eats, GrabFood). Globally, food service and retail account for **421 million tonnes** of wasted food every year (UNEP Food Waste Index Report 2024).

Enterprise inventory ERPs cost **$199–$400/month** and demand uploading confidential sales ledgers to third-party clouds. Surplus-bag apps charge **$1.79–$3+ per bag** and only react *after* food is already over-produced.

**Takar** gives any local shop owner three practical daily tools in one **100% browser-local, offline-ready web app (0 bytes uploaded)**:
1. **Morning Prep Desk (In-Browser Ridge ML + Newsvendor Optimizer):** Fits a closed-form L2 Ridge demand model (`<3 ms`) on 28-day POS history (or any uploaded Square/Toast/Moka `.csv`) and solves the perishable Newsvendor Critical Ratio $CR = \frac{p - c}{(p - c) + (c - s)}$ to output exact batch sizes $Q^*$ calibrated for tomorrow's weather, weekday, and local foot traffic — with a live interactive 3D isometric counter and a reproducible 21-day train / 7-day unseen test backtest.
2. **Delivery Commission & Ingredient Inflation Margin X-Ray:** Exposes bestselling menu items that silently bleed cash at 15–30% delivery fees + supplier cost inflation, and computes safe delivery menu pricing to the nearest $0.25.
3. **6 PM Closing-Hour Surplus Rescue:** Enforces a strict marginal packaging cost floor, calculates kg of food & CO₂e kept out of landfill, generates a downloadable **1080×1350 PNG Neighborhood Rescue Poster**, and drafts direct WhatsApp/Instagram pickup broadcasts (English & Bahasa Indonesia) with **0% middleman fees**.

## Verified Reproducible Out-of-Sample Backtest (`npm test`)
Trained chronologically on Days 1–21 and evaluated strictly out-of-sample on unseen Days 22–28 across 3 realistic local shop profiles:

| Local Shop Profile | Takar Newsvendor ML Profit (Waste %) | 7-Day Moving Avg (Waste %) | Naive Yesterday Copy (Waste %) | Gut-Feel +15% Buffer (Waste %) |
|---|---|---|---|---|
| **Sora Neighborhood Bakehouse** | **$3,865.90 (3.4%)** | $2,982.00 (15.7%) | $2,662.20 (20.3%) | $3,293.05 (20.1%) |
| **Kampus Bento & Kopi Kiosk** | **$3,901.75 (3.3%)** | $3,144.80 (13.4%) | $2,448.40 (22.4%) | $3,796.05 (8.4%) |
| **Tani Corner Fresh Market** | **$3,058.85 (3.1%)** | $2,349.15 (14.6%) | $2,128.20 (18.4%) | $2,557.65 (18.8%) |

## Security & Architecture
- **Zero backend / zero tracking:** Strict Content Security Policy (`connect-src 'none'`, `script-src 'self'`, `frame-ancestors 'none'`).
- **Zero raw `innerHTML`:** 100% DOM `createElement` / `textContent` rendering blocks XSS from untrusted CSV cell names.
- **POS CSV Hardening:** Enforces a 5 MB file limit, rejects spoofed binaries (`%PDF-`, `PK\x03\x04`, `MZ`, PNG/JPG), and neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`) on all `.csv` exports.

## Run Locally & Test
```bash
# Run automated ML, backtest, margin, rescue & security test suite
npm test

# Serve locally on any static HTTP server
npx serve .
```
