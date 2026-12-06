// RiskScope market engine — a seeded, time-advancing singleton that simulates
// perp venues, prediction markets, an LP fill stream and a protocol account
// book. Prices come from the live provider chain (Pyth when an API key is
// configured, else Jupiter's free Solana DEX feed); when both fail the engine
// runs a geometric random walk labeled SIM. Venue/portfolio/account data is
// simulated regardless of the price source.
// All clients polling the API observe one consistent, advancing world.

import type { LPFill, MarketMakerAccount, PerpMarket, PredictionMarket, PricePoint, PriceSource, ProtocolAccount, ProviderStatus, TraderPortfolio } from "@/lib/types";
import { mulberry32, gaussian, clamp } from "@/lib/rng";
import { probAbove } from "@/lib/risk/predictions";
import { fetchLivePrices, pythConfigured, type LiveAttempt } from "@/lib/engine/price-feed";
import {
  DEFAULT_SEED,
  INSURANCE_FUND_BALANCE,
  seedMakerBook,
  seedPerpMarkets,
  seedPredictionMarkets,
  seedProtocolAccounts,
  seedTraderPortfolio,
  type SeedPrices,
} from "@/lib/engine/fixtures";

const HISTORY_MAX = 540; // price samples (~18 min at 2 s)
const OI_HISTORY_MAX = 260; // OI samples (~8 min live; seeded 24 h at 5-min spacing)
const FILLS_MAX = 40;
const FILL_TTL = 10 * 60 * 1000;
// Free Jupiter feed refreshed once a minute; paid Pyth can be polled faster.
const PRICE_REFRESH_MS = process.env.PYTH_API_KEY ? 20_000 : 60_000;

interface AssetState {
  price: number;
  prevPrice?: number;
  dailyVol: number;
  source: "pyth" | "jupiter" | "sim";
  confidence?: number;
  publishedAt?: number;
}

export interface PriceFeedStatus {
  source: PriceSource; // provider actually feeding engine prices
  status: "live" | "unavailable";
  latencyMs?: number;
  detail?: string;
  pyth: ProviderStatus;
  jupiter: ProviderStatus;
}

interface EngineState {
  initialized: boolean;
  now: number;
  tick: number;
  seed: SeedPrices;
  assets: Record<string, AssetState>;
  stablePrice: number; // simulated stablecoin (depeg monitor)
  markets: PerpMarket[];
  predictions: PredictionMarket[];
  priceHistory: Record<string, { t: number; p: number }[]>;
  oiHistory: { t: number; total: number; long: number; short: number }[];
  fills: LPFill[];
  mmAccounts: MarketMakerAccount[];
  trader: TraderPortfolio;
  protocolAccounts: ProtocolAccount[];
  insuranceBalance: number;
  priceFeed: PriceFeedStatus;
  lastLiveAttempt: number;
  liveRefreshing: boolean;
  liveSeeded: Record<string, boolean>; // per-asset live history reseeded
  rand: () => number;
}

declare global {
  // eslint-disable-next-line no-var
  var __riskscope_engine: EngineState | undefined;
}

function initState(now: number): EngineState {
  const rand = mulberry32(0x5eed_2026);
  // Seed prices from the last known Pyth values when available is handled
  // asynchronously after init; here we start from static defaults.
  const seed: SeedPrices = { ...DEFAULT_SEED };
  const assets: Record<string, AssetState> = {
    SOL: { price: seed.SOL, dailyVol: 0.042, source: "sim" },
    BTC: { price: seed.BTC, dailyVol: 0.031, source: "sim" },
    ETH: { price: seed.ETH, dailyVol: 0.045, source: "sim" },
  };
  const markets = seedPerpMarkets(seed, now);
  const predictions = seedPredictionMarkets(seed, now);
  const state: EngineState = {
    initialized: true,
    now,
    tick: 0,
    seed,
    assets,
    stablePrice: 1.0002,
    markets,
    predictions,
    priceHistory: { SOL: [], BTC: [], ETH: [] },
    oiHistory: [],
    fills: [],
    mmAccounts: seedMakerBook(seed, predictions),
    trader: seedTraderPortfolio(seed, predictions),
    protocolAccounts: seedProtocolAccounts(seed, rand),
    insuranceBalance: INSURANCE_FUND_BALANCE,
    priceFeed: {
      source: "sim",
      status: "unavailable",
      detail: "not yet attempted",
      pyth: { status: pythConfigured() ? "unavailable" : "skipped", detail: pythConfigured() ? "not yet attempted" : "PYTH_API_KEY not set" },
      jupiter: { status: "unavailable", detail: "not yet attempted" },
    },
    lastLiveAttempt: 0,
    liveRefreshing: false,
    liveSeeded: { SOL: false, BTC: false, ETH: false },
    rand,
  };
  seedHistory(state);
  seedFills(state);
  return state;
}

/** Backfill 24 h of price and OI history so charts look alive immediately. */
function seedHistory(state: EngineState) {
  const stepMs = 5 * 60 * 1000;
  const points = 288;
  for (const base of Object.keys(state.assets)) {
    const vol = state.assets[base].dailyVol;
    const perStep = vol / Math.sqrt(86_400 / 300); // 5-min vol
    let p = state.assets[base].price;
    const arr: { t: number; p: number }[] = [];
    // walk backwards from now, then reverse
    for (let i = 0; i < points; i++) {
      arr.push({ t: state.now - i * stepMs, p });
      p = p * Math.exp(-perStep * perStep * 0.5 + perStep * gaussian(state.rand) * -1);
    }
    arr.reverse();
    state.priceHistory[base] = arr.slice(-HISTORY_MAX);
  }
  // OI history: wander around the CURRENT total with slow drift so the seeded
  // 24 h segment lands exactly on the live value (no step at the seam).
  const totalOiUsd0 = state.markets.reduce((a, m) => a + (m.longOi + m.shortOi) * state.assets[m.base].price, 0);
  const longShare0 =
    totalOiUsd0 > 0
      ? state.markets.reduce((a, m) => a + m.longOi * state.assets[m.base].price, 0) / totalOiUsd0
      : 0.5;
  let mult = 1;
  let share = longShare0;
  for (let i = 0; i < points; i++) {
    mult *= 1 + 0.004 * gaussian(state.rand);
    share = clamp(share + 0.003 * gaussian(state.rand), longShare0 - 0.08, longShare0 + 0.08);
    const total = totalOiUsd0 * mult;
    state.oiHistory.push({
      t: state.now - (points - i) * stepMs,
      total,
      long: total * share,
      short: total * (1 - share),
    });
  }
}

function seedFills(state: EngineState) {
  for (const acct of state.mmAccounts) {
    const count = acct.kind === "perp" ? 6 : 4;
    for (let i = 0; i < count; i++) {
      const t = state.now - Math.floor(state.rand() * 8 * 60 * 1000);
      state.fills.push(makeFill(state, acct, t));
    }
  }
  state.fills.sort((a, b) => b.time - a.time);
}

function makeFill(state: EngineState, acct: MarketMakerAccount, t: number): LPFill {
  const rand = state.rand;
  if (acct.kind === "perp") {
    const price = state.assets[acct.base as string].price;
    const side = rand() > 0.5 ? "long" : "short";
    const qty = acct.base === "BTC" ? 0.05 + rand() * 0.6 : acct.base === "ETH" ? 0.5 + rand() * 9 : 5 + rand() * 90;
    return {
      id: `fill-${t}-${Math.floor(rand() * 1e6)}`,
      marketId: acct.marketId,
      symbol: acct.symbol,
      kind: "perp",
      side,
      qty,
      fillPrice: price * (1 + (rand() - 0.5) * 0.002),
      priceNow: price,
      time: t,
    };
  }
  const m = state.predictions.find((x) => x.id === acct.marketId);
  const yesPrice = m ? m.yesPrice : 0.5;
  const side = rand() > 0.5 ? "YES" : "NO";
  const price = side === "YES" ? yesPrice : 1 - yesPrice;
  return {
    id: `fill-${t}-${Math.floor(rand() * 1e6)}`,
    marketId: acct.marketId,
    symbol: acct.symbol,
    kind: "prediction",
    side,
    qty: 500 + Math.floor(rand() * 20_000),
    fillPrice: price * (1 + (rand() - 0.5) * 0.01),
    priceNow: price,
    time: t,
  };
}

// ---------------------------------------------------------------------------
// Simulation stepping
// ---------------------------------------------------------------------------

function stepPrices(state: EngineState, dtSec: number) {
  for (const base of Object.keys(state.assets)) {
    const a = state.assets[base];
    if (a.source !== "sim") {
      // Live print from Pyth/Jupiter: hold the real price until the next
      // provider refresh instead of simulating movement on top of it.
      a.prevPrice = a.price;
      continue;
    }
    const sigma = a.dailyVol / Math.sqrt(86_400);
    const z = gaussian(state.rand);
    const prev = a.price;
    // thin-tailed jump: 0.2% of steps get a news jump
    const jump = state.rand() < 0.002 ? (state.rand() > 0.5 ? 1 : -1) * a.dailyVol * 0.35 : 0;
    a.price = Math.max(0.01, a.price * Math.exp(-0.5 * sigma * sigma + sigma * z + jump));
    a.prevPrice = prev;
  }
  // simulated stable: mostly pinned, rare micro-dips
  const drift = gaussian(state.rand) * 0.00002;
  if (state.rand() < 0.004) {
    state.stablePrice = clamp(state.stablePrice - 0.002 - state.rand() * 0.002, 0.982, 1.0);
  } else {
    state.stablePrice = clamp(state.stablePrice + drift + (1.0002 - state.stablePrice) * 0.02, 0.98, 1.002);
  }
}

function stepMarkets(state: EngineState, dtSec: number) {
  for (const m of state.markets) {
    // funding mean-reverts around a base level with noise
    const base = 0.0001 + (m.longOi / Math.max(m.openInterest, 1) - 0.5) * 0.0004;
    m.fundingRate += (base - m.fundingRate) * 0.01 + gaussian(state.rand) * 0.00001;
    m.fundingRate = clamp(m.fundingRate, -0.0008, 0.0008);
    // random flow adjusts OI
    if (state.rand() < 0.18) {
      const isLong = state.rand() > 0.5;
      const price = state.assets[m.base].price;
      const notional = (5_000 + state.rand() * 90_000) / price;
      if (isLong) {
        m.longOi += notional;
        m.shortOi = Math.max(m.shortOi - notional * 0.4, m.openInterest * 0.1);
      } else {
        m.shortOi += notional;
        m.longOi = Math.max(m.longOi - notional * 0.4, m.openInterest * 0.1);
      }
      m.openInterest = m.longOi + m.shortOi;
      m.dailyVolume += notional * price * (state.rand() * 0.02);
    }
  }
}

function stepPredictions(state: EngineState) {
  for (const m of state.predictions) {
    const prev = m.yesPrice;
    let target: number;
    if (m.spotLinked && m.strike !== undefined) {
      const spot = state.assets[m.spotLinked].price;
      const years = Math.max((m.resolutionAt - state.now) / (365 * 24 * 3600 * 1000), 1 / (365 * 24));
      target = probAbove({ spot, strike: m.strike, dailyVol: m.dailyVol, yearsToResolution: years });
    } else {
      // random walk with mean reversion to the day's anchor + news jumps
      target = m.yesPrice + gaussian(state.rand) * m.dailyVol * 0.12;
      if (state.rand() < 0.01) target += (state.rand() > 0.5 ? 1 : -1) * (0.02 + state.rand() * 0.05);
    }
    m.yesPrice = clamp(m.yesPrice + (target - m.yesPrice) * (m.spotLinked ? 0.35 : 0.08), 0.01, 0.99);
    m.prevYesPrice = prev;
    m.volume += state.rand() * 800;
  }
}

function stepFills(state: EngineState, dtSec: number) {
  // refresh mark prices of existing fills
  for (const f of state.fills) {
    if (f.kind === "perp") {
      f.priceNow = state.assets[marketBaseOf(state, f.marketId)].price;
    } else {
      const m = state.predictions.find((x) => x.id === f.marketId);
      if (m) f.priceNow = f.side === "YES" ? m.yesPrice : 1 - m.yesPrice;
    }
  }
  // expire old fills
  state.fills = state.fills.filter((f) => state.now - f.time < FILL_TTL);
  // occasional new fill
  if (state.rand() < 0.22 && state.fills.length < FILLS_MAX) {
    const acct = state.mmAccounts[Math.floor(state.rand() * state.mmAccounts.length)];
    state.fills.unshift(makeFill(state, acct, state.now));
  }
}

function marketBaseOf(state: EngineState, marketId: string): string {
  const m = state.markets.find((x) => x.id === marketId);
  return m ? m.base : "SOL";
}

function sampleHistory(state: EngineState) {
  for (const base of Object.keys(state.assets)) {
    const arr = state.priceHistory[base];
    arr.push({ t: state.now, p: state.assets[base].price });
    if (arr.length > HISTORY_MAX) arr.splice(0, arr.length - HISTORY_MAX);
  }
  let longUsd = 0;
  let shortUsd = 0;
  for (const m of state.markets) {
    const price = state.assets[m.base].price;
    longUsd += m.longOi * price;
    shortUsd += m.shortOi * price;
  }
  state.oiHistory.push({ t: state.now, total: longUsd + shortUsd, long: longUsd, short: shortUsd });
  if (state.oiHistory.length > OI_HISTORY_MAX) state.oiHistory.splice(0, state.oiHistory.length - OI_HISTORY_MAX);
}

// ---------------------------------------------------------------------------
// Live price refresh (fire-and-forget; never blocks advance())
// ---------------------------------------------------------------------------

function attemptStatus(attempts: LiveAttempt[], provider: "pyth" | "jupiter"): ProviderStatus {
  const a = attempts.find((x) => x.provider === provider);
  if (!a) return { status: "skipped", detail: "not attempted" };
  return { status: a.status === "live" ? "live" : a.status, latencyMs: a.latencyMs, detail: a.detail };
}

/**
 * Rebuild an asset's 24 h price history so the chart starts at the provider's
 * real price from ~24 h ago and ends exactly on the live print. This makes the
 * dashboard's 24 h change metric real instead of a seeded random walk.
 */
function reseedLiveHistory(state: EngineState, base: string, price: number, price24hAgo: number) {
  const stepMs = 5 * 60 * 1000;
  const points = 288;
  const growth = price / price24hAgo - 1;
  const arr: { t: number; p: number }[] = [];
  for (let i = 0; i < points; i++) {
    const frac = i / (points - 1);
    const drift = price24hAgo * (1 + growth * frac);
    const noise = 1 + gaussian(state.rand) * 0.0015;
    arr.push({ t: state.now - (points - 1 - i) * stepMs, p: drift * noise });
  }
  arr[0].p = price24hAgo;
  arr[arr.length - 1].p = price;
  state.priceHistory[base] = arr.slice(-HISTORY_MAX);
}

/** Re-seed the 24 h OI (USD) history around CURRENT OI and prices. */
function reseedOiHistory(state: EngineState) {
  const stepMs = 5 * 60 * 1000;
  const points = 288;
  state.oiHistory = [];
  const totalOiUsd0 = state.markets.reduce((a, m) => a + (m.longOi + m.shortOi) * state.assets[m.base].price, 0);
  const longShare0 =
    totalOiUsd0 > 0
      ? state.markets.reduce((a, m) => a + m.longOi * state.assets[m.base].price, 0) / totalOiUsd0
      : 0.5;
  let mult = 1;
  let share = longShare0;
  for (let i = 0; i < points; i++) {
    mult *= 1 + 0.004 * gaussian(state.rand);
    share = clamp(share + 0.003 * gaussian(state.rand), longShare0 - 0.08, longShare0 + 0.08);
    const total = totalOiUsd0 * mult;
    state.oiHistory.push({
      t: state.now - (points - i) * stepMs,
      total,
      long: total * share,
      short: total * (1 - share),
    });
  }
}

/** Apply live provider points to engine state; reseeds 24h history on first live print. */
export function applyLivePoints(state: EngineState, source: "pyth" | "jupiter", points: PricePoint[]) {
  let anyFirstLive = false;
  for (const p of points) {
    const a = state.assets[p.base];
    if (!a) continue;
    a.price = p.price;
    a.source = source;
    a.confidence = p.confidence;
    a.publishedAt = p.publishedAt;
    if (!state.liveSeeded[p.base]) {
      // First live print for this asset: rebuild the 24 h chart from the
      // provider's real 24 h change so % change and charts are real.
      reseedLiveHistory(state, p.base, p.price, p.prevPrice);
      state.liveSeeded[p.base] = true;
      anyFirstLive = true;
    }
  }
  if (anyFirstLive) reseedOiHistory(state);
}

function maybeRefreshPrices(state: EngineState) {
  const now = Date.now();
  if (state.liveRefreshing || now - state.lastLiveAttempt < PRICE_REFRESH_MS) return;
  state.liveRefreshing = true;
  state.lastLiveAttempt = now;
  void fetchLivePrices(3000)
    .then((res) => {
      state.liveRefreshing = false;
      state.priceFeed.pyth = attemptStatus(res.attempts, "pyth");
      state.priceFeed.jupiter = attemptStatus(res.attempts, "jupiter");
      if (res.status === "live" && res.points && res.source !== "sim") {
        state.priceFeed.source = res.source;
        state.priceFeed.status = "live";
        state.priceFeed.latencyMs = res.latencyMs;
        state.priceFeed.detail = res.source === "pyth" ? "Pyth Hermes (paid plan)" : "Jupiter Solana DEX feed (free)";
        applyLivePoints(state, res.source, res.points);
      } else {
        // Keep the last live prices and their provenance; only the feed status
        // degrades so the UI can warn about stale data.
        state.priceFeed.status = "unavailable";
        state.priceFeed.latencyMs = res.latencyMs;
        state.priceFeed.detail = res.detail ?? "providers unreachable";
        if (!state.liveSeeded.SOL) state.priceFeed.source = "sim";
      }
    })
    .catch(() => {
      state.liveRefreshing = false;
      state.priceFeed.status = "unavailable";
      state.priceFeed.detail = "live fetch failed";
    });
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function advance(state: EngineState, nowMs: number) {
  maybeRefreshPrices(state);
  let dt = nowMs - state.now;
  if (dt <= 0) return;
  if (dt > 60_000) dt = 60_000; // after idle, simulate at most the last minute
  const step = 2_000;
  while (dt > 0) {
    const d = Math.min(step, dt) / 1000;
    stepPrices(state, d);
    stepMarkets(state, d);
    stepPredictions(state);
    stepFills(state, d);
    sampleHistory(state);
    dt -= step;
    state.tick += 1;
  }
  state.now = nowMs;
}

export function pricePoints(state: EngineState): PricePoint[] {
  return Object.entries(state.assets).map(([base, a]) => ({
    base,
    price: a.price,
    prevPrice: a.prevPrice ?? a.price,
    dailyVol: a.dailyVol,
    source: a.source,
    confidence: a.confidence,
    publishedAt: a.publishedAt,
  }));
}

export function priceMap(state: EngineState): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [base, a] of Object.entries(state.assets)) out[base] = a.price;
  return out;
}

export function getEngine(): EngineState {
  if (!globalThis.__riskscope_engine) {
    globalThis.__riskscope_engine = initState(Date.now());
  }
  return globalThis.__riskscope_engine;
}

export function snapshot(nowMs: number): EngineState {
  const state = getEngine();
  advance(state, nowMs);
  return state;
}

export type { EngineState };
