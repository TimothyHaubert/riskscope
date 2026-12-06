# RiskScope — Product Specification

**Unified risk dashboards for perpetuals and prediction markets on Solana**

- **Version:** 1.0 (hackathon build — Solana "Perps and Prediction Markets", submission due 2026-12-08)
- **Track:** Infrastructure — *risk dashboards*
- **Status:** Implemented in this repository (see `README.md` for the working demo)

---

## 1. Problem

Perpetual futures and prediction markets have become the two highest-volume on-chain verticals on Solana, yet the risk tooling around them is fragmented and primitive:

1. **Traders** run leverage across multiple perp venues (cross-margin on one, isolated on another) and hold directional prediction-market positions at the same time. No single screen tells them their *true* aggregate liquidation distance, funding burn, or what a market-wide shock does to the whole book. Today they do this with a spreadsheet and a notepad, and liquidations happen anyway.
2. **Liquidity providers and market makers** quote both asset pairs (perps) and probabilities (prediction markets). Their risk is inventory skew and adverse selection, not leverage — and no dashboard computes probability-book markouts or suggests on-chain hedges against a skewed inventory.
3. **Protocol teams and risk managers** monitor open interest, insurance-fund solvency, oracle health and liquidation-cascade exposure with ad-hoc scripts. When an oracle lags or a depeg starts, they find out from Twitter, not from a dashboard.

The hackathon brief lists **"risk dashboards"** under its Infrastructure category. RiskScope is that product: one real-time, read-only risk terminal that unifies perps and prediction markets into a single risk model, powered by live Solana RPC and a live price-provider chain (Pyth oracle when a paid-plan key is configured; Jupiter's Solana DEX price feed by default).

**The one-line pitch:** *Know your liquidation distance, funding burn and tail risk across every venue — before the liquidator does.*

## 2. Users and personas

| Persona | Frequency of use | Core question | Primary tabs |
|---|---|---|---|
| **Levered trader** ("Nina") | many times a day | "Am I about to get liquidated? What does an SOL drop do to my whole book?" | Trader |
| **LP / market maker** ("Marc") | continuously while quoting | "How skewed is my inventory? How much am I losing to adverse selection? What hedges it?" | LP / MM |
| **Protocol / risk team** ("Dana") | hourly + alert-driven | "Is open interest concentrating? Will a 15% shock cascade? Is the oracle healthy? Can the insurance fund absorb the worst case?" | Protocol |

All three read the same underlying risk model — they differ only in lens. This is deliberate: a single shared risk core keeps the product honest (one source of truth for what "risk" means) and mirrors how real trading desks work.

## 3. Product principles

1. **Read-only by design.** RiskScope never holds keys and never executes. It audits on-chain and simulated state. This makes it instantly safe to try, and the trust story is simple.
2. **Show the formula, not just the number.** Every metric ships with its definition (Section 5) and the UI exposes inputs. Risk numbers you can't reproduce are useless.
3. **Never break during a demo.** Every live data source (Solana RPC, price providers) has a clearly-labeled fallback (`PYTH LIVE` / `JUP LIVE` / `SIM` badges). The dashboard degrades gracefully, never blanks.
4. **Seconds matter.** Risk is a streaming problem. Server state advances continuously; clients poll at 2–3 s so every connected screen sees a consistent, advancing market.
5. **Belong on Solana, not just "on a website".** Real RPC wallet reads, Solana-native price sources (Jupiter DEX aggregation; Pyth with a plan key), and the cascade simulator's throughput narrative all lean on Solana's speed and oracle ecosystem.

## 4. Scope

### 4.1 In scope (v1 — this build)

- Multi-venue perp portfolio risk: equity, unrealized PnL, maintenance-margin health factor, exact liquidation prices, funding accrual and projected funding burn.
- Prediction-market position risk: mark-to-market vs implied probability, max-gain/max-loss profile, resolution-time risk, implied-probability sensitivity.
- Unified portfolio: cross-venue equity, parametric VaR (95/99), scenario stress grid (±5%…±30% price shocks), correlation-aware aggregation, worst-scenario ranking.
- LP/MM analytics: net delta and inventory skew per market, adverse-selection markout meter, hedge suggestions sized in base units, exposure concentration.
- Protocol analytics: open interest and long/short skew over time, liquidation-cascade simulator (shock → liquidatable accounts → cascade amplification), oracle health panel, insurance-fund solvency vs tail loss, at-risk account ranking, alert feed.
- Real Solana integration: mainnet RPC wallet audit (SOL balance, SPL token accounts), a live price-provider chain (Pyth Hermes with confidence intervals when a paid-plan key is configured; Jupiter DEX prices by default), source-status health panel.

### 4.2 Out of scope (v1) — roadmap

- Write transactions (deleveraging, one-click hedges, auto-top-ups).
- Historical backtesting over on-chain archives.
- Non-Solana chains.
- Auth/accounts — v1 is stateless read-only; personalization arrives with wallet-based sessions in v2.

## 5. Risk model — metric definitions

All pure functions live in `lib/risk/` and are unit-tested (`tests/`). Amounts are in USDC unless stated.

### 5.1 Perps (`lib/risk/perps.ts`)

| Metric | Definition / formula |
|---|---|
| Notional | `N = size · P` (size in base units, P = mark price) |
| Unrealized PnL | long: `size·(P − Pₑ)`; short: `size·(Pₑ − P)` |
| Initial margin | `IM = size·Pₑ / L` (L = leverage at entry) |
| Maintenance margin | `MM = m·N` with venue maintenance-margin ratio `m` |
| Equity (isolated) | `IM + uPnL` |
| **Liquidation price** | price where equity = maintenance requirement: long `P* = Pₑ·(1 − 1/L)/(1 − m)`; short `P* = Pₑ·(1 + 1/L)/(1 + m)` |
| Margin ratio | `equity / N` |
| **Health factor** | `marginRatio / m` — liquidation at 1.0, warn < 1.5 |
| Funding burn | `N · f` per funding interval; projected daily = `N · f₈h · 3` |
| Liq. distance | `(P* − P)/P` for longs, `(P − P*)/P` for shorts |

Liquidation prices are additionally verified by a numeric root-finder (`brentq`) in tests — the closed form and the numeric solution must agree within 1e-6 relative tolerance.

### 5.2 Prediction markets (`lib/risk/predictions.ts`)

| Metric | Definition / formula |
|---|---|
| Implied probability | YES price `p ∈ (0,1)` (shares redeem 1 USDC if correct) |
| Mark-to-market | YES: `shares·p`; NO: `shares·(1−p)` |
| Cost basis | `shares · avgPrice` |
| Unrealized PnL | `MTM − cost` |
| Max value / max loss | win: `shares` − cost; lose: `−cost` — a bounded payoff profile, unlike perps |
| Breakeven probability | `avgPrice` for YES (must resolve above cost to profit) |
| Resolution risk | time-to-resolution vs position size: large positions in near-dated markets are flagged |
| Sensitivity | PnL change per 1 pp probability move = `shares · 0.01` |

### 5.3 Portfolio aggregation (`lib/risk/portfolio.ts`)

| Metric | Definition |
|---|---|
| Total equity | Σ venue equity + Σ prediction MTM |
| Gross / net exposure | Σ \|N\| ; Σ signed N (perps) + directional prediction exposure |
| Parametric VaR | `z_α · σ_p · E` with per-asset daily vol σᵢ, correlation ρ, portfolio vol `σ_p = √(wᵀΣw)` |
| Stress grid | price shocks of −30…+30% applied per asset; prediction positions re-priced by implied-probability shift consistent with the shock; portfolio PnL per cell |
| Worst scenario | argmin over the grid, shown with its PnL and the accounts it would liquidate |

### 5.4 LP / market maker (`lib/risk/lp.ts`)

| Metric | Definition |
|---|---|
| Net delta | `Σ signed inventory` per asset market; probability markets: `sharesYES − sharesNO` exposure via spot-linked proxy |
| Inventory skew | `(long − short)/(long + short)` |
| Markout (adverse selection) | `P_now − P_at_fill` signed by inventory side, aggregated per market over recent fills |
| Hedge suggestion | trade that neutralizes net delta: `−netDelta` base units on the most liquid perp market, with cost estimate |
| Concentration | largest single-market exposure / total inventory |

### 5.5 Protocol (`lib/risk/protocol.ts`)

| Metric | Definition |
|---|---|
| Open interest | Σ \|N\| across venues; long/short OI ratio |
| Cascade simulator | shock asset prices by s% → recompute every simulated account's health → liquidatable accounts are closed (liquidation fee bled to insurance fund) → flows re-shock price → repeat until stable; reports total liquidated notional, accounts hit, cascade multiplier |
| Oracle health | last heartbeat age, confidence interval width (Pyth `conf` when a Pyth key is active; provider label otherwise), staleness flag with per-provider budgets (Pyth 30 s / Jupiter 180 s / sim 120 s) |
| Insurance solvency | insurance fund balance vs worst-case cascade loss; coverage ratio and "survivable shock" level |
| Alerts | rule engine over all of the above (Section 6) |

## 6. Alerts (v1 rule set)

| Alert | Condition (default) | Severity |
|---|---|---|
| Liquidation imminent | portfolio health < 1.10 | critical |
| Liquidation warning | health < 1.5 | warn |
| Funding burn | projected daily funding > 0.5% of equity | warn |
| Position near liq | single position within 5% of its liq price | critical |
| Oracle stale | live price older than its provider budget (Pyth 30 s / Jupiter 180 s) | warn |
| Oracle confidence | Pyth conf/price > 1% | warn |
| Depeg watch | simulated stable price outside 0.995–1.005 | critical |
| Cascade risk | shock ≥ 10% liquidates > 5% of OI | warn |
| Insurance thin | coverage ratio < 2× worst-case loss | critical |
| Resolution risk | prediction position > 15% of equity, resolves < 48 h | warn |

## 7. Data architecture

```
┌────────────┐   poll 2–3s   ┌──────────────────────────────┐
│  Browser   │──────────────▶│ Next.js API routes (server)  │
│ (3 role    │               │  /api/markets  /api/portfolio │
│  tabs)     │◀──────────────│  /api/lp  /api/protocol       │
└────────────┘   JSON        │  /api/alerts /api/stress      │
                             │  /api/solana/wallet           │
                             └──────┬───────────┬───────────┘
                                    │           │
                    ┌───────────────┘           └────────────┐
                    ▼                                        ▼
        ┌──────────────────────┐              ┌────────────────────────┐
        │ Simulated market     │              │ LIVE sources           │
        │ engine (singleton):  │              │ · Solana JSON-RPC      │
        │ · venues, funding, OI│              │   (getBalance, SPL     │
        │ · prob walks, books  │              │   token accounts)      │
        │ · account book, fills│              │ · Price provider chain │
        │   (prices held when  │              │   Pyth (paid key) →    │
        │   provider is live)  │              │   Jupiter (free) → SIM │
        └──────────────────────┘              └────────────────────────┘
```

- **Simulated engine** (`lib/engine/market-engine.ts`): seeded, time-advancing singleton so all clients share one consistent world; models perps venues (cross/isolated margin, funding, OI), prediction markets (probabilities drift with news shocks, resolution dates), an account book for cascade simulation, and recent LP fills. When a live price provider is active, price prints are **held** (no simulated movement on top of real data); venue/portfolio/account simulation continues off the live marks.
- **Price provider chain** (`lib/engine/price-feed.ts` → `pyth.ts` / `jupiter.ts`): Pyth Hermes first when `PYTH_API_KEY` is configured (paid plan; bearer-authenticated against `pyth.dourolabs.app/hermes`), else Jupiter's free Solana DEX aggregation (`lite-api.jup.ag`, token search with deepest-verified-pool selection, real 24 h change). Every refresh is fire-and-forget, cached, time-boxed, and degrades gracefully to the seeded walk.
- **Live layer** (`lib/engine/solana.ts`): real `@solana/web3.js` Connection for wallet audits, cached with TTL and wrapped in timeouts; every panel displays its data-source badge (`PYTH LIVE` / `JUP LIVE` / `SIM`) and latency.
- **Risk core** (`lib/risk/*`): pure, deterministic, dependency-free functions — fully unit-tested and reusable by future backend services (keeper, alerting bot).

### 7.1 Data provenance & freshness (honest matrix)

| Section | Data | Live or simulated | Notes |
|---|---|---|---|
| Header strip | Prices, 24 h change | **Live** (Jupiter default / Pyth with key) | refreshed ~60 s; real prints held, never re-walked |
| Trader tab | Liquidation prices, health factor, funding burn, VaR, stress grid | **Computed on live prices** over a simulated demo portfolio | the math is the product; positions are demo fixtures |
| Wallet audit | SOL/SPL balances | **Live** mainnet RPC | user-supplied address |
| LP/MM tab | Inventory skew, markouts, hedge suggestions | Simulated book, **live marks** | fills are seeded |
| Protocol tab | OI charts, cascade simulator, insurance fund, at-risk accounts | Simulated book, **live marks** | cascade is a model by design |
| Protocol tab | Oracle health (age, staleness) | **Live** | per-provider staleness budgets |
| Prediction markets | Questions, volumes, liquidity | Simulated fixtures | spot-linked probabilities re-anchor to live spot |
| Venue parameters | Max leverage, MMR, liq fee, funding | Simulated (representative of real perps venues) | real venue APIs are post-hackathon roadmap |

Roadmap for full liveness (post-hackathon): real venue adapters (Drift/Adrena/future perps venues via their public APIs or account decoding), real prediction-market feeds (Polymarket/Solana AMMs), and user-connect (wallet read) portfolio import.

## 8. API surface (v1)

| Route | Method | Returns |
|---|---|---|
| `/api/health` | GET | data-source status (active price provider, RPC reachable, engine tick) |
| `/api/markets` | GET | perp + prediction markets with prices, funding, OI, prob, resolution |
| `/api/portfolio` | GET | trader positions + full risk snapshot (equity, health, liq prices, funding, VaR) |
| `/api/lp` | GET | LP inventory, skew, markouts, hedge suggestions |
| `/api/protocol` | GET | OI stats, oracle health, insurance solvency, top at-risk accounts |
| `/api/protocol/cascade?shock=10` | GET | cascade simulation result for a given shock |
| `/api/alerts` | GET | current alert list |
| `/api/solana/wallet?address=…` | GET | real on-chain SOL balance + token accounts (validated address, cached) |

All responses are JSON with `generatedAt` timestamps; errors return `{ error }` with proper status codes.

## 9. UI

Single-page dark trading terminal (slate-950 base, green/red P&L semantics, monospace numerics) with three role tabs:

- **Trader** — equity/health hero gauges, position table with inline liq-distance bars, funding burn, VaR card, stress-grid heatmap, price sparklines, wallet audit panel (real RPC).
- **LP / MM** — inventory and skew table per market, markout meter, hedge suggestion cards with one-glance sizing, concentration donut.
- **Protocol** — OI area chart with long/short ratio, cascade shock slider + results, oracle health cards, insurance-fund solvency bar, at-risk accounts table, alert feed (also surfaces as a header ticker).

## 10. Success metrics (post-hackathon)

- Trader: weekly retention of connected wallets; % of sessions that end with a risk-reducing action.
- LP: number of venues quoting with RiskScope open; hedge-suggestion acceptance rate.
- Protocol: teams running it as their default risk screen; alerts fired before incidents (precision/recall on simulated incidents).

## 11. Why this belongs on Solana

1. **Speed makes risk real-time.** Sub-second finality means the risk engine can track positions at the pace risk actually changes; on slower chains a "real-time" dashboard is a lie.
2. **Pyth oracles carry confidence intervals** — Solana's native oracle lets the dashboard display *data quality*, not just price (a unique risk feature). Since Pyth's July 2026 Core Upgrade the Hermes API requires a paid data plan; RiskScope keeps first-class Pyth support behind `PYTH_API_KEY` and defaults to Jupiter's free on-chain DEX price aggregation, so the terminal still streams real Solana market data out of the box.
3. **Composability**: one read-only auditor can cover many venues (perps DEXs, prediction AMMs) because everything is on one state machine — cross-chain risk aggregation is unsolvable; cross-program aggregation on Solana is trivial.
4. **Fee economics**: polling position state on Solana is cheap enough to do continuously for free users.

## 12. Build / repo map

- `lib/risk/` — pure risk functions (tested)
- `lib/engine/` — market simulation, price provider chain (Pyth/Jupiter), Solana client
- `app/api/` — API routes (tested)
- `app/page.tsx`, `app/components/` — dashboard UI
- `tests/` — vitest suites; `TEST_RESULTS.md` — recorded results
- `README.md` — run instructions

*Disclaimer: RiskScope is an analytics tool. Nothing here is financial advice. Simulated data is clearly labeled; the demo portfolio is fictional.*
