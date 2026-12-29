# Takar — Local Shop Prep, Delivery Margin & Surplus Rescue Copilot

![Takar Editorial Preview](./store-assets/takar-devpost-thumbnail-1200x800.png)

**Track:** Community and Social Good (*VentureForge: Winter Break Startup Challenge*)  
**Live App (0 bytes uploaded, zero sign-up):** `https://renxlice.github.io/takar/`  
**One-Page Business Brief (PDF):** `https://renxlice.github.io/takar/Takar-One-Page-Business-Brief.pdf`  
**License:** MIT

## Why Takar Exists
Independent neighborhood bakeries, cafés, campus kiosks, and corner markets survive on **3%–5% typical pre-tax profit margins** (National Restaurant Association, post-pandemic medians around 2.8%–4.0%) after a **35% jump in wholesale food costs** since 2019, while perishable bakery and fresh-food counters lose roughly **10%–12% of stock** to daily guesswork (ReFED) and pay **15%–30% per order** in third-party delivery app commissions (DoorDash Basic 15% / Plus 25% / Premier 30%; Uber Eats Lite 20% / Plus 25–30% / Premium 30%; GrabFood 20–30%). Globally, food service (290M t) and retail (131M t) account for **421 million tonnes (40%)** of consumer-level food waste each year (UNEP Food Waste Index Report 2024).

Enterprise inventory ERPs like MarketMan start around **$249–$449+/month per location** (plus setup fees and annual contracts) and require uploading sales records to cloud servers. Surplus-bag marketplaces like Too Good To Go take a per-bag commission on heavily discounted (~33% retail) bags and only react *after* food is already over-produced.

**Takar** gives any local shop owner three practical daily tools in one **100% browser-local, offline-ready web app (0 bytes uploaded)**:
1. **Morning Prep Desk (In-Browser Ridge ML + Newsvendor Optimizer):** Fits a closed-form L2 Ridge demand model (`<3 ms`) on 28-day POS history — or any template-free POS/Excel CSV in English or Bahasa Indonesia (Moka, Majoo, Kasir Pintar, Square, Toast, auto-skipping report headers, aggregating same-day receipts, inferring unit price from `Total Sales`/`Omzet`, auto-detecting USD vs. IDR Rupiah, plus an interactive **Adjust columns** mapper) — and solves the perishable Newsvendor Critical Ratio $CR = \frac{p - c}{(p - c) + (c - s)}$ to output exact batch sizes $Q^*$ calibrated for tomorrow's weather, weekday, and local foot traffic, paired with an interactive 3D counter and chronological 21-day train / 7-day unseen test backtest.
2. **Delivery Commission & Ingredient Inflation Margin X-Ray:** Exposes bestselling menu items that silently bleed cash at 15–30% delivery fees + supplier cost inflation, and computes safe delivery menu pricing to the nearest $0.25.
3. **6 PM Closing-Hour Surplus Rescue:** Enforces a strict marginal packaging cost floor, calculates kg of food & CO₂e kept out of landfill, generates a downloadable **1080×1350 PNG Neighborhood Rescue Poster**, and drafts direct WhatsApp/Instagram pickup broadcasts (English & Bahasa Indonesia) with **0% middleman fees**.

## Verified Reproducible Synthetic Backtest (`npm test`)
To make results 100% reproducible without exposing private merchant records, the three built-in shop profiles are deterministic synthetic 28-day POS simulations (seeded with `mulberry32` in `src/engine.js`) trained chronologically on Days 1–21 and evaluated strictly out-of-sample on unseen Days 22–28. Any shop owner can also upload their own POS `.csv` (comma, semicolon, UTF-8 BOM, USD or IDR) directly in the browser:

| Simulated Local Shop Profile | Takar Newsvendor ML Profit (Waste %) | 7-Day Moving Avg (Waste %) | Naive Yesterday Copy (Waste %) | Gut-Feel +15% Buffer (Waste %) |
|---|---|---|---|---|
| **Sora Neighborhood Bakehouse** | **$3,865.90 (3.4%)** | $2,982.00 (15.7%) | $2,662.20 (20.3%) | $3,293.05 (20.1%) |
| **Kampus Bento & Kopi Kiosk** | **$3,901.75 (3.3%)** | $3,144.80 (13.4%) | $2,448.40 (22.4%) | $3,796.05 (8.4%) |
| **Tani Corner Fresh Market** | **$3,058.85 (3.1%)** | $2,349.15 (14.6%) | $2,128.20 (18.4%) | $2,557.65 (18.8%) |

## Tools, AI & Sources
- **Solo Founder:** Andi Ryaas Saputra Effendy (`@codewithandi`) — product concept, problem research, UI/UX direction, QA testing, and deployment.
- **Tech Stack & AI Tools:** Zero-dependency vanilla ES Modules (HTML5 Canvas, CSS, JS), Node.js (`npm test`), GitHub Pages, Remotion, and FFmpeg. AI tools used for development and media assistance: **Gemini / Antigravity** (coding assistance & hero artwork) and **Edge Neural TTS** (English video narration).
- **Published Sources:** UNEP Food Waste Index Report (2024), ReFED, National Restaurant Association (2024–2025), FAO Food Wastage Footprint (~2.5 kg CO₂e/kg), and public merchant fee schedules from DoorDash, Uber Eats, GrabFood, MarketMan, and Too Good To Go.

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
