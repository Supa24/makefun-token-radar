// Launch Signal Radar: the model. One sealed snapshot of the protocol universe in, one ranked
// board of pre-token protocols out.
//
// The starter model multiplies every protocol's TVL by one flat constant. This model instead
// calibrates itself on the snapshot's own live-token protocols: for each category it takes the
// median market-cap-to-TVL ratio of the protocols in that category whose token already trades,
// and values a pre-token protocol as if its token traded at its category's own going rate:
//
//   base       = tvl_usd x category_multiple        (median mcap/TVL of live peers, winsorised)
//   growthMult = clamp(1 + clamp(change_7d, -50, 100) / 100 x 0.6, 0.55, 1.6)
//   tenureMult = 0.7 + 0.5 x min(age_days, 1460) / 1460   (unknown age scores as 550 days)
//   reachMult  = 1 + 0.03 x min(chains - 1, 5)
//   implied    = max(1, round(base x growthMult x tenureMult x reachMult))
//
// Every figure comes from the snapshot itself; no protocol name is ever special-cased, and the
// same function scores every row. The board ranks every pre-token protocol that is a product in
// its own right (the watchlist's own exclusions: no wrapped, staked or bridged product of a token
// that already trades, no versioned pool, no exchange), plus every watchlist slug unconditionally:
// the watchlist is the floor, never the ceiling. Live-token protocols are never ranked; the
// dashboard shows them apart, at the market's own values.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's version label, stated in the dashboard. */
export const MODEL_VERSION = 'launch-signal-2';

/** The model's constants, all stated in the dashboard's model panel. */
export const MODEL = {
  ratio_floor: 0.05,
  ratio_cap: 20,
  min_category_samples: 3,
  growth_weight: 0.6,
  growth_floor_pct: -50,
  growth_cap_pct: 100,
  growth_mult_floor: 0.55,
  tenure_base: 0.7,
  tenure_range: 0.5,
  tenure_days: 1460,
  unknown_age_days: 550,
  reach_per_chain: 0.03,
  reach_max_extra_chains: 5,
};

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  signal: number;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    growth_multiplier: number;
    tenure_multiplier: number;
    reach_multiplier: number;
  };
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the dashboard shows the market's value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  ratio: number | null;
}

/** The dashboard's compact view of one board row. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  watchlist: boolean;
  signal: number;
  implied_value_usd: number;
  mult: number;
  growth_mult: number;
  tenure_mult: number;
  reach_mult: number;
  steps: string[];
}

/** Everything the dashboard renders, from the snapshot. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  pretoken_universe: number;
  global_multiple: number;
  category_multiples: { category: string; multiple: number; samples: number }[];
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** Whole days from `listedAt` to `asOf`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_LEAD = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/**
 * Whether a pre-token protocol is a product in its own right rather than a wrapped, staked or
 * bridged claim on a token that already trades: the same exclusions the house's watchlist rule
 * states, applied to the whole pre-token universe so the early board stays honest.
 */
export function isOwnProduct(p: SnapshotProtocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_LEAD.test(p.name)) return false;
  return true;
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The calibration table: the median market-cap-to-TVL ratio of the snapshot's live-token
 * protocols, per category and overall. Ratios are winsorised so one mispriced micro-cap
 * cannot bend a whole category.
 */
export function calibrate(protocols: SnapshotProtocol[]): { global: number; byCategory: Map<string, { multiple: number; samples: number }> } {
  const ratiosByCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of protocols) {
    if (isPreToken(p) || p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = clamp(p.mcap_usd / p.tvl_usd, MODEL.ratio_floor, MODEL.ratio_cap);
    all.push(ratio);
    if (p.category !== null) {
      const list = ratiosByCategory.get(p.category) ?? [];
      list.push(ratio);
      ratiosByCategory.set(p.category, list);
    }
  }
  const global = all.length > 0 ? median(all) : 1;
  const byCategory = new Map<string, { multiple: number; samples: number }>();
  for (const [category, ratios] of ratiosByCategory) {
    if (ratios.length >= MODEL.min_category_samples) {
      byCategory.set(category, { multiple: median(ratios), samples: ratios.length });
    }
  }
  return { global, byCategory };
}

/** The four multipliers and the implied value one protocol gets. */
export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
  calib: { global: number; byCategory: Map<string, { multiple: number; samples: number }> },
): { implied: number; multiple: number; growthMult: number; tenureMult: number; reachMult: number; age: number | null } {
  const multiple = (p.category !== null ? calib.byCategory.get(p.category)?.multiple : undefined) ?? calib.global;
  const growthPct = clamp(p.change_7d ?? 0, MODEL.growth_floor_pct, MODEL.growth_cap_pct);
  const growthMult = Math.max(MODEL.growth_mult_floor, 1 + (growthPct / 100) * MODEL.growth_weight);
  const age = ageDays(asOf, p.listed_at);
  const ageForModel = age ?? MODEL.unknown_age_days;
  const tenureMult = MODEL.tenure_base + (clamp(ageForModel, 0, MODEL.tenure_days) / MODEL.tenure_days) * MODEL.tenure_range;
  const reachMult = 1 + MODEL.reach_per_chain * Math.min(Math.max(p.chains.length - 1, 0), MODEL.reach_max_extra_chains);
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growthMult * tenureMult * reachMult));
  return { implied, multiple, growthMult, tenureMult, reachMult, age };
}

/**
 * A 0-100 signal score for the dashboard's at-a-glance column: log-scaled TVL (40), seven-day
 * growth (25), tenure without a token (20), watchlist membership (10) and multi-chain reach (5).
 * It orders nothing on the board (implied value does); it summarises why a row sits where it does.
 */
export function signalScore(p: SnapshotProtocol, age: number | null, onWatchlist: boolean, maxLogTvl: number): number {
  const tvlPart = maxLogTvl > 0 ? (Math.log10(Math.max(p.tvl_usd, 1)) / maxLogTvl) * 40 : 0;
  const growthPart = ((clamp(p.change_7d ?? 0, MODEL.growth_floor_pct, MODEL.growth_cap_pct) - MODEL.growth_floor_pct) / (MODEL.growth_cap_pct - MODEL.growth_floor_pct)) * 25;
  const tenurePart = (clamp(age ?? MODEL.unknown_age_days, 0, MODEL.tenure_days) / MODEL.tenure_days) * 20;
  const reachPart = Math.min(Math.max(p.chains.length - 1, 0), MODEL.reach_max_extra_chains);
  return Math.round(tvlPart + growthPart + tenurePart + (onWatchlist ? 10 : 0) + reachPart);
}

/** The protocols the board ranks: every watchlist slug, plus every own-product pre-token protocol. */
export function buildBoard(snapshot: Snapshot): { board: BoardRow[]; calib: { global: number; byCategory: Map<string, { multiple: number; samples: number }> } } {
  const calib = calibrate(snapshot.protocols);
  const watch = new Set(snapshot.watchlist);
  const chosen = snapshot.protocols.filter((p) => isPreToken(p) && (watch.has(p.slug) || isOwnProduct(p)));
  const maxLogTvl = Math.max(...chosen.map((p) => Math.log10(Math.max(p.tvl_usd, 1))));
  const scored = chosen.map((p) => {
    const v = impliedValue(p, snapshot.as_of, calib);
    return { p, ...v, signal: signalScore(p, v.age, watch.has(p.slug), maxLogTvl) };
  });
  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));
  const board = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.age,
    watchlist: watch.has(s.p.slug),
    signal: s.signal,
    implied_value_usd: s.implied,
    model: {
      category_multiple: round4(s.multiple),
      growth_multiplier: round4(s.growthMult),
      tenure_multiplier: round4(s.tenureMult),
      reach_multiplier: round4(s.reachMult),
    },
    farm_steps: farmSteps(s.p, s.age),
  }));
  return { board, calib };
}

// ---------------------------------------------------------------- farm plans

/** Rough per-transaction gas in dollars on a chain, as the snapshot names it. */
const GAS_USD: Record<string, number> = {
  Ethereum: 6, Solana: 0.05, Base: 0.15, Arbitrum: 0.25, Optimism: 0.25, 'BNB Chain': 0.2,
  Polygon: 0.02, Avalanche: 0.3, 'zkSync Era': 0.2, Linea: 0.2, Scroll: 0.25, Mantle: 0.1,
  Sui: 0.02, Aptos: 0.02, Tron: 0.5, Bitcoin: 1.5,
};

function gasFor(chain: string): number {
  return GAS_USD[chain] ?? 0.5;
}

function money(n: number): string {
  return n >= 100 ? `$${Math.round(n)}` : `$${n.toFixed(2).replace(/\.?0+$/, '')}`;
}

/** The capital a sensible first farm position needs, tiered by the protocol's own TVL. */
function capitalFor(tvl: number): number {
  if (tvl >= 5_000_000_000) return 500;
  if (tvl >= 1_000_000_000) return 250;
  if (tvl >= 250_000_000) return 150;
  if (tvl >= 50_000_000) return 100;
  return 50;
}

/** How long a position should stay open, from the protocol's age: younger means a longer window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 540) return 45;
  return 30;
}

/** The core farming action for a category, in words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply ${money(capital)} of USDC to ${n} on ${chain}, then borrow a small amount against it and repay, so both sides of the market record your wallet.`;
  if (c.includes('dex') || c.includes('aggregator')) return `Swap ${money(capital)} through ${n} on ${chain} in a few separate trades, then leave a small position in its main liquidity pool.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('option')) return `Deposit ${money(capital)} of margin on ${n} and trade one small position a week, keeping total fees modest and the account active.`;
  if (c.includes('yield') || c.includes('leveraged') || c.includes('farm')) return `Deposit ${money(capital)} into ${n}'s main vault or pool on ${chain} and leave the position untouched while it accrues.`;
  if (c.includes('prediction')) return `Fund ${money(capital)} on ${n} and hold positions in two or three active markets until they settle.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit ${money(capital)} into a ${n} curated vault on ${chain} and keep the vault shares in the same wallet.`;
  if (c.includes('rwa')) return `Mint ${money(capital)} of ${n}'s yield-bearing asset on ${chain} and hold it in the farming wallet.`;
  if (c.includes('insurance')) return `Buy ${money(capital)} of cover from ${n} on ${chain} and keep the policy until it expires.`;
  if (c.includes('gaming') || c.includes('game')) return `Play ${n}'s core loop on ${chain} with ${money(capital)} of in-game spend spread over several sessions, not one.`;
  if (c.includes('stable')) return `Mint or deposit ${money(capital)} of the stable asset through ${n} on ${chain} and hold it in the farming wallet.`;
  return `Deposit ${money(capital)} of USDC into ${n} on ${chain} and make one real transaction with it, so the protocol records genuine usage.`;
}

/**
 * A protocol's farm plan: six steps derived from its own record (category, first chain, TVL,
 * age), each with what it costs and how long it takes. No hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const gas = gasFor(chain);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const weekly = Math.max(0.1, gas * 2);
  const steps = [
    `Set up a fresh wallet for ${p.name} alone and fund it on ${chain} with ${money(capital + gas * 6)} (the position plus gas headroom). Cost: about ${money(gas)} of gas to fund. Time: 10 minutes.`,
    `${actionFor(p, capital, chain)} Cost: ${money(capital)} of capital plus about ${money(gas * 2)} of gas. Time: 15 minutes to set up.`,
    `Open ${p.name}'s own points, rewards or quests page from the app itself and enrol the wallet if it offers one; never follow a claim link from social media. Cost: nothing to enrol. Time: 5 minutes.`,
    `Repeat one qualifying action every week (a deposit, a swap, a borrow or a vote) so the wallet shows steady use, not a one-day burst. Cost: about ${money(weekly)} of gas a week. Time: 10 minutes a week.`,
    `Hold the position for at least ${hold} days, across several weekly snapshots, before withdrawing anything. Cost: the ${money(capital)} stays deployed and carries the protocol's own smart-contract risk. Time: ${hold} days.`,
    `Keep a farm log with the wallet address, every transaction hash and the dates, and recheck the position monthly until the protocol announces a token or a points season ends. Cost: nothing but the log. Time: 5 minutes a month.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

// ---------------------------------------------------------------- dashboard data

/** The live-token protocols, by market cap, for the dashboard's Already trading view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, 40)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      ratio: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { board, calib } = buildBoard(snapshot);
  const live = liveRows(snapshot);
  const watch = new Set(snapshot.watchlist);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !watch.has(r.slug)).length,
    live_size: live.length,
    pretoken_universe: snapshot.protocols.filter(isPreToken).length,
    global_multiple: round4(calib.global),
    category_multiples: [...calib.byCategory.entries()]
      .map(([category, v]) => ({ category, multiple: round4(v.multiple), samples: v.samples }))
      .sort((a, b) => b.multiple - a.multiple || (a.category < b.category ? -1 : 1)),
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      age_days: r.age_days,
      watchlist: r.watchlist,
      signal: r.signal,
      implied_value_usd: r.implied_value_usd,
      mult: r.model.category_multiple,
      growth_mult: r.model.growth_multiplier,
      tenure_mult: r.model.tenure_multiplier,
      reach_mult: r.model.reach_multiplier,
      steps: r.farm_steps,
    })),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const validSlugs = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!validSlugs.has(r.slug)) return `${r.slug} is not one of the snapshot's protocols`;
  for (let i = 0; i < board.length; i++) if (board[i]!.rank !== i + 1) return `rank ${i + 1} is ${board[i]!.rank}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'every row shares one implied value: not a ranking';
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
