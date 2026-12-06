<<<<<<< HEAD
# RiskScope

**Unified risk dashboards for perpetuals and prediction markets on Solana.**

Built for the Solana **Perps & Prediction Markets** hackathon (Infrastructure track — *risk dashboards*). One read-only, real-time terminal that answers the three questions nobody can answer today:

- **Traders:** *Am I about to get liquidated? What does an SOL drop do to my whole book?* → exact liquidation prices per position, portfolio health factor, funding burn, parametric VaR, a ±30% stress grid, and prediction positions priced as bounded payoffs.
- **LPs / market makers:** *How skewed is my inventory? How much am I losing to adverse selection? What hedges it?* → net delta and skew per market (perps **and** probability books via digital-option delta), markout meters, and delta-neutralizing hedge suggestions.
- **Protocol teams:** *Will a shock cascade? Is the oracle healthy? Can the insurance fund absorb the worst case?* → long/short open-interest monitor, an interactive liquidation-cascade simulator (shock → liquidations → flows re-shock price), oracle staleness/confidence panel, stablecoin depeg monitor, insurance-fund coverage.

## What is real vs simulated

| Data | Source | Badge |
|---|---|---|
| Asset prices + 24 h change (SOL/BTC/ETH) | **Live provider chain**: Pyth Hermes (paid plan, `PYTH_API_KEY`) → **Jupiter Solana DEX feed** (free, keyless default) → seeded walk. Live prints are held until the next refresh — never walked on top of. | `PYTH LIVE` / `JUP LIVE` / `SIM` |
| Wallet balances (SOL + SPL tokens) | **Real Solana mainnet JSON-RPC** (`api.mainnet-beta.solana.com`, overridable) | `RPC LIVE` |
| Venues, funding, OI, positions, LP book, prediction markets, 240-account protocol book | Simulated demo world (seeded, time-advancing, consistent across all clients); spot-linked prediction probabilities re-anchor to the live spot | labeled in-UI |

The demo never breaks: every live source degrades gracefully to clearly-labeled simulation.

> **Why Jupiter by default?** Pyth's July 2026 Core Upgrade moved the free Hermes API behind a paid data plan (Starter $500/mo, API-key auth via `pyth.dourolabs.app/hermes`). RiskScope keeps full Pyth support — set `PYTH_API_KEY` and the engine prefers Pyth (with its signed confidence intervals) automatically — but ships keyless with Jupiter's free DEX-aggregated prices so the demo shows real market data out of the box.

## Quick start

```bash
npm install
npm run dev        # http://localhost:3000
```

```bash
npm run build && npm start   # production
npm test                     # 130 vitest tests (risk math + engine + API + providers)
```

Optional environment overrides:

```bash
SOLANA_RPC_URL=https://your-helius-rpc     # any Solana JSON-RPC endpoint
PYTH_API_KEY=pt_xxx                        # enables Pyth-first price chain (paid plan)
PYTH_HERMES_URL=https://pyth.dourolabs.app/hermes  # auto-set when PYTH_API_KEY is present
JUP_TOKENS_URL=https://lite-api.jup.ag/tokens/v2/search    # free price provider
```

## Architecture

```
Browser (3 role tabs, polls every 3s)
   │
   ▼
Next.js API routes ── /api/markets /api/portfolio /api/lp
                      /api/protocol(/cascade) /api/alerts
                      /api/health /api/solana/wallet
   │
   ├── lib/risk/*      pure, unit-tested risk math (liq prices, VaR,
   │                   stress, digital delta, cascade simulator, alerts)
   ├── lib/engine/*    seeded market-engine singleton (venues, prediction
   │                   markets, LP fills, protocol account book)
   │                   + price provider chain (Pyth → Jupiter → sim)
   │                   + Solana RPC client
   └── lib/types.ts    shared domain model
```

Full details — personas, metric definitions with formulas, alert rule set, data architecture, roadmap — live in [`PRODUCT_SPEC.md`](./PRODUCT_SPEC.md). Recorded verification evidence (130 tests, live API smoke, browser checks, defects found & fixed) is in [`TEST_RESULTS.md`](./TEST_RESULTS.md).

## Key formulas

- Isolated liquidation price: long `P* = Pₑ(1 − 1/L)/(1 − m)` · short `P* = Pₑ(1 + 1/L)/(1 + m)` — verified against a numeric bisection solver in tests.
- Health factor: `equity / maintenance requirement` (liquidation at 1.0), computed per position, per venue (cross pools vs isolated margins handled differently) and for the whole portfolio.
- Prediction delta: cash-or-nothing digital `φ(d₂)/(S·σ_τ)`, blended with a fat-tail regime mixture so far-OTM probability books stay hedgeable.
- VaR: `z_α · √(wᵀΣw) · equity` with per-asset daily vols and a correlation matrix.

## Hackathon submission notes

- **Track:** Infrastructure — risk dashboards (a listed build category).
- **Why Solana:** sub-second finality makes real-time risk honest; prices come from Solana-native sources (Pyth when a paid plan key is configured, Jupiter's on-chain DEX aggregation by default — the only oracle exposing confidence intervals is Pyth, and the dashboard shows data *quality*, not just price when it is active); one state machine means one read-only auditor can cover every venue — cross-chain risk aggregation is unsolvable, cross-program aggregation on Solana is trivial.
- **Read-only by design:** no keys, no transactions — the demo is instantly safe to try.
- All work in this repository was produced for this hackathon; no existing codebase was reused.

## Disclaimer

Analytics only — not financial advice. The simulated venues, portfolios and account books are fictional demo data; prices stream live from Jupiter/Pyth and wallet audits hit real Solana mainnet RPC.
=======
# riskscope
RiskScope: risk dashboards for Solana perps &amp; prediction markets
>>>>>>> 35f8a2a388ddd8006fdd2703ed1bdb19759586c7bbbcfd6705c304cd2d1f35d1
