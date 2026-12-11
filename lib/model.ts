// Token Launch Radar — the model.
//
// One sealed snapshot in, one ranked board out. The board ranks protocols that record no
// token yet by an implied value derived only from the snapshot's own figures, and sets the
// protocols whose token already trades aside as the calibration set the model learned from.
//
// What this model does that a flat "TVL x constant" board does not:
//
//   1. The multiple is calibrated per category from the snapshot itself. For each category,
//      take the token-bearing protocols in it, compute market cap / TVL for each, and use
//      the median — shrunk toward the global median when the category has few peers, so a
//      category with two wild outliers cannot hijack the board. A lending protocol is
//      valued like lending tokens actually trade; a DEX like DEX tokens trade.
//   2. Growth is damped, not linear: a +120% week is mostly noise and incentives, so the
//      factor saturates (tanh) instead of tripling the value.
//   3. Time spent tokenless counts both ways in one curve: a protocol that has run for
//      years with real TVL and still records no token has survived (worth more) and is
//      overdue (more likely to launch); a three-week-old protocol is discounted.
//   4. Every row carries an uncertainty band (the category peers' 25th–75th percentile
//      multiples run through the same formula) and a confidence label that says how much
//      evidence backs the number. The implied value is this entry's claim, stated with
//      its error bars, never a promise and never make.fun's claim.
//
//   implied = tvl x category_multiple x growth_factor x age_factor x breadth_factor
//
// No protocol name is special-cased anywhere. The same function scores every row; the
// watchlist is covered because the gate requires it, and the early rows below the floor
// are picked by implied value, not raw TVL — the radar's job is to find the small hot
// ones before they cross the floor, not to re-list the biggest.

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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-calibrated-1';

/** Board size: the 40 watchlist rows plus early finds below the floor. */
export const BOARD_ROWS = 200;
/** Live-token protocols shown set aside, by market cap, as the calibration proof. */
export const LIVE_ROWS = 24;

/** Categories that are products of a token that already trades, never a launch to come. */
const PRODUCT_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Records no token in the snapshot. Wording matters: records none, not "has none". */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/** A wrapped/staked/bridged/exchange product of a token that already trades. */
export function isProductOfLiveToken(p: SnapshotProtocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return true;
  if (WRAPPED_WORD.test(p.name) || EXCHANGE_PREFIX.test(p.name)) return true;
  return false;
}

/** Eligible for the ranked board: pre-token, and not a product of a live token. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return recordsNoToken(p) && !isProductOfLiveToken(p) && !VERSION_SUFFIX.test(p.name);
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot is missing protocols/watchlist');
  }
  return raw;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const at = (sorted.length - 1) * q;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (at - lo);
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export interface CategoryMultiple {
  category: string;
  peers: number;
  median: number;
  p25: number;
  p75: number;
  /** Median after shrinkage toward the global median; the multiple actually used. */
  used: number;
  used_low: number;
  used_high: number;
}

export interface Calibration {
  global_median: number;
  global_p25: number;
  global_p75: number;
  token_peers: number;
  by_category: Map<string, CategoryMultiple>;
}

/**
 * Learn mcap/TVL multiples from the snapshot's token-bearing protocols.
 * Shrinkage weight n/(n+4) in log space: 4 peers = halfway to the category median.
 */
export function calibrate(protocols: SnapshotProtocol[]): Calibration {
  const ratios = protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .map((p) => ({ category: p.category ?? 'Uncategorised', ratio: p.mcap_usd! / p.tvl_usd }));
  const all = ratios.map((r) => r.ratio).sort((a, b) => a - b);
  const global_median = quantile(all, 0.5);
  const global_p25 = quantile(all, 0.25);
  const global_p75 = quantile(all, 0.75);

  const grouped = new Map<string, number[]>();
  for (const r of ratios) {
    const list = grouped.get(r.category) ?? [];
    list.push(r.ratio);
    grouped.set(r.category, list);
  }
  const shrink = (value: number, anchor: number, n: number) => {
    const w = n / (n + 4);
    return Math.exp(w * Math.log(Math.max(value, 1e-6)) + (1 - w) * Math.log(anchor));
  };
  const by_category = new Map<string, CategoryMultiple>();
  for (const [category, list] of grouped) {
    const sorted = [...list].sort((a, b) => a - b);
    const median = quantile(sorted, 0.5);
    const p25 = quantile(sorted, 0.25);
    const p75 = quantile(sorted, 0.75);
    by_category.set(category, {
      category,
      peers: list.length,
      median,
      p25,
      p75,
      used: clamp(shrink(median, global_median, list.length), 0.02, 3),
      used_low: clamp(shrink(p25, global_p25, list.length), 0.01, 3),
      used_high: clamp(shrink(p75, global_p75, list.length), 0.02, 5),
    });
  }
  return { global_median, global_p25, global_p75, token_peers: ratios.length, by_category };
}

export interface Scored {
  protocol: SnapshotProtocol;
  implied_value_usd: number;
  band_low_usd: number;
  band_high_usd: number;
  multiple: number;
  multiple_peers: number;
  growth_factor: number;
  age_factor: number;
  breadth_factor: number;
  age_days: number | null;
  confidence: 'high' | 'medium' | 'low';
  on_watchlist: boolean;
}

function ageDays(p: SnapshotProtocol, asOf: string): number | null {
  if (p.listed_at === null) return null;
  const days = Math.round((Date.parse(asOf) - Date.parse(p.listed_at)) / 86_400_000);
  return Number.isFinite(days) && days >= 0 ? days : null;
}

/** Score one pre-token protocol. Pure function of the snapshot row + calibration. */
export function score(p: SnapshotProtocol, cal: Calibration, asOf: string, onWatchlist: boolean): Scored {
  const cat = cal.by_category.get(p.category ?? 'Uncategorised');
  const multiple = cat?.used ?? cal.global_median;
  const low = cat?.used_low ?? cal.global_p25;
  const high = cat?.used_high ?? cal.global_p75;
  const peers = cat?.peers ?? 0;

  // Damped growth: tanh saturates, so a euphoric week cannot triple the claim.
  const growth_factor = p.change_7d === null ? 1 : 1 + 0.35 * Math.tanh(p.change_7d / 25);
  // Tokenless survival curve: 0.75 newborn -> ~1.20 long-run survivor, half-life ~1.5y.
  const age = ageDays(p, asOf);
  const age_factor = age === null ? 0.95 : 0.75 + 0.45 * (1 - Math.exp(-age / 540));
  // Multi-chain presence is distribution; worth a little, capped.
  const breadth_factor = 1 + 0.02 * Math.min(Math.max(p.chains.length - 1, 0), 5);

  const rest = p.tvl_usd * growth_factor * age_factor * breadth_factor;
  const confidence: Scored['confidence'] =
    peers >= 8 && p.change_7d !== null && age !== null ? 'high' : peers >= 3 ? 'medium' : 'low';
  return {
    protocol: p,
    implied_value_usd: Math.max(1, Math.round(rest * multiple)),
    band_low_usd: Math.max(1, Math.round(rest * low)),
    band_high_usd: Math.max(1, Math.round(rest * high)),
    multiple,
    multiple_peers: peers,
    growth_factor,
    age_factor,
    breadth_factor,
    age_days: age,
    confidence,
    on_watchlist: onWatchlist,
  };
}

// ---------------------------------------------------------------- farm plans
//
// A farm plan is concrete or it is a slogan. Each plan names the action for the
// protocol's category, the cheapest chain it runs on, an example position size
// scaled to the protocol (big enough to register, small enough to survive being
// wrong), what it costs, and how long to keep it up. Every plan ends with the
// exit discipline most boards skip: points are worth nothing until a token
// exists, and most protocols never issue one.

/** Rough gas character per chain, cheapest first; used to pick where to farm. */
const CHEAP_CHAINS = ['Base', 'Arbitrum', 'Optimism', 'Polygon', 'BNB Chain', 'Solana', 'Avalanche', 'Gnosis', 'Linea', 'Scroll', 'zkSync Era', 'Ethereum'];

function farmChain(p: SnapshotProtocol): string {
  for (const c of CHEAP_CHAINS) if (p.chains.includes(c)) return c;
  return p.chains[0] ?? 'its main chain';
}

function money(x: number): string {
  if (x >= 1e9) return `$${(x / 1e9).toFixed(2)}B`;
  if (x >= 1e6) return `$${(x / 1e6).toFixed(1)}M`;
  if (x >= 1e3) return `$${Math.round(x / 1e3)}k`;
  return `$${Math.round(x)}`;
}

/** Example size: ~0.001% of TVL, clamped to a retail-survivable $100–$5,000. */
function exampleSize(p: SnapshotProtocol): number {
  return Math.round(clamp(p.tvl_usd * 0.00001, 100, 5000) / 10) * 10;
}

interface Playbook {
  action: (name: string, chain: string, size: string) => string;
  repeat: string;
}

const PLAYBOOKS: Record<string, Playbook> = {
  'Risk Curators': {
    action: (n, c, s) => `Deposit about ${s} of a stablecoin or ETH into a ${n}-curated vault on ${c}; curator vaults are where its TVL actually sits, so that is the balance a future points program can see.`,
    repeat: 'Hold through at least one full vault epoch (30–90 days) without withdrawing; curators reward sticky capital, and a same-week in-and-out reads as mercenary.',
  },
  'Onchain Capital Allocator': {
    action: (n, c, s) => `Deposit about ${s} into a ${n} vault on ${c} and leave it allocated; allocator points, where they exist, accrue on time-weighted deposits, not on clicks.`,
    repeat: 'Top up once a month rather than churning; keep the same wallet for every deposit so the history compounds under one address.',
  },
  Dexs: {
    action: (n, c, s) => `Provide about ${s} of liquidity to a liquid pair on ${n} (${c}) and make 2–3 real swaps a week; DEX airdrops have historically weighted LP depth plus genuine trading, not either alone.`,
    repeat: 'Keep the LP position for 60+ days and rebalance only when the pair drifts; impermanent loss is the real cost here, so pick a stable or blue-chip pair.',
  },
  Lending: {
    action: (n, c, s) => `Supply about ${s} of ETH or a stablecoin on ${n} (${c}), then borrow a small amount against it and repay after a few weeks; using both sides is what separates a user from a parked balance.`,
    repeat: 'Repeat the supply-borrow-repay cycle monthly with the same wallet; keep health factor comfortably above liquidation at all times.',
  },
  Yield: {
    action: (n, c, s) => `Deposit about ${s} into ${n}'s core yield product on ${c} and claim/reinvest rewards weekly; visible, repeated use of the main product is the signal that counts.`,
    repeat: 'Stay for a full quarter if the yield itself is acceptable without any token; if the yield only makes sense with an airdrop, the position is too big.',
  },
  'Yield Aggregator': {
    action: (n, c, s) => `Deposit about ${s} into a ${n} strategy vault on ${c}; aggregators see exactly which wallets supplied the capital their strategies ran on.`,
    repeat: 'Hold 60–90 days and harvest at least twice; a wallet that only ever deposited once looks identical to a Sybil farm.',
  },
  Derivatives: {
    action: (n, c, s) => `Trade on ${n} (${c}) with about ${s} of margin across several weeks — real, varied positions, not wash volume; derivatives airdrops weight fees paid and open-interest time.`,
    repeat: 'Trade small and often rather than one leveraged bet; funding and fees are the cost, and a liquidation ends the farm and the capital together.',
  },
  RWA: {
    action: (n, c, s) => `Buy or deposit about ${s} into ${n}'s tokenised product on ${c} and complete any identity checks it asks for; RWA protocols can only reward wallets they are allowed to pay.`,
    repeat: 'Hold through at least one yield distribution cycle (monthly or quarterly) so the position shows as a holder, not a passer-by.',
  },
  CDP: {
    action: (n, c, s) => `Mint or hold about ${s} of ${n}'s stablecoin on ${c} and use it in one other protocol (lend it or LP it); CDP systems reward the wallets that give the stablecoin circulation.`,
    repeat: 'Keep some balance for 90+ days and avoid mint-redeem loops; peg risk is the cost, so size it like the example, not like savings.',
  },
  'Basis Trading': {
    action: (n, c, s) => `Deposit about ${s} into ${n}'s basis/delta-neutral vault on ${c}; these protocols see exactly which wallets funded the hedged positions their TVL is made of.`,
    repeat: 'Hold through at least one funding-rate cycle (4–8 weeks); the cost is funding turning negative, so check the vault\'s realised yield weekly.',
  },
  'Prediction Market': {
    action: (n, c, s) => `Trade on ${n} (${c}) with about ${s} spread across several markets you actually have a view on, and provide liquidity in one quiet market; prediction markets have every reason to reward volume, liquidity and being right.`,
    repeat: 'Trade weekly for two months rather than one big bet; resolution risk is the cost, so never put the whole example size on a single outcome.',
  },
  'Liquidity Manager': {
    action: (n, c, s) => `Deposit about ${s} into a ${n}-managed liquidity position on ${c}; managers track the wallets whose capital their strategies rebalanced.`,
    repeat: 'Leave it managed for 60+ days; fees and impermanent loss are the costs, so choose a pair you would hold anyway.',
  },
  'Staking Pool': {
    action: (n, c, s) => `Stake about ${s} of the native asset through ${n} on ${c} and keep the receipt token in the same wallet; staking pools know their stakers by address and duration.`,
    repeat: 'Stay staked for a full quarter and claim rewards at least twice; unbonding time is the cost, so do not stake money you may need.',
  },
  Restaking: {
    action: (n, c, s) => `Restake about ${s} of ETH/LST through ${n} on ${c} and delegate to an operator; restaking systems record stake, operator choice and duration per wallet.`,
    repeat: 'Stay delegated 90+ days; slashing and lock-up are the real costs, so only restake what you can leave untouched.',
  },
  'Collateral Markets': {
    action: (n, c, s) => `Restake or delegate about ${s} of ETH/LST through ${n} on ${c} to an operator, and leave it securing services; collateral markets track stake by wallet and duration.`,
    repeat: 'Stay delegated for a full quarter; slashing and lock-up are the real costs, so only stake what you can leave untouched.',
  },
};

const DEFAULT_PLAYBOOK: Playbook = {
  action: (n, c, s) => `Use ${n}'s main product on ${c} with about ${s}: deposit, trade or stake through its own interface, from one wallet you keep, so the activity is attributable to you.`,
  repeat: 'Return weekly for at least two months and use more than one feature; breadth plus duration is what every past points program has weighted.',
};

export function farmSteps(s: Scored): string[] {
  const p = s.protocol;
  const chain = farmChain(p);
  const size = money(exampleSize(p));
  const book = PLAYBOOKS[p.category ?? ''] ?? DEFAULT_PLAYBOOK;
  const gasNote = chain === 'Ethereum'
    ? 'Budget $15–60 of gas per transaction on Ethereum and batch actions; the same steps on its cheapest chain cost cents.'
    : `Gas on ${chain} is typically under $1 per transaction; budget about $20 total for setup, deposits and claims.`;
  const growthNote = p.change_7d !== null && p.change_7d < -8
    ? `Caution: TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in seven days — wait for it to stabilise for two weeks before sizing up; farming a shrinking protocol buys a bigger share of less.`
    : p.change_7d !== null && p.change_7d > 15
      ? `TVL is up ${p.change_7d.toFixed(1)}% in seven days; enter in two tranches a week apart so a momentum reversal does not trap the whole position at the top.`
      : 'Check the protocol\'s own docs and socials monthly for a points program or snapshot hints, and keep records of dates and amounts.';
  return [
    book.action(p.name, chain, size),
    book.repeat,
    gasNote,
    growthNote,
    `Exit discipline: this board values a hypothetical token at ${money(s.implied_value_usd)} (band ${money(s.band_low_usd)}–${money(s.band_high_usd)}), but ${p.name} records no token today and may never issue one. Only farm with money whose yield or use you would accept if no token ever comes.`,
  ].map((step) => step.slice(0, 600));
}

// ------------------------------------------------------------------- the board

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
  on_watchlist: boolean;
  implied_value_usd: number;
  band_low_usd: number;
  band_high_usd: number;
  confidence: 'high' | 'medium' | 'low';
  model: {
    category_multiple: number;
    multiple_peers: number;
    growth_factor: number;
    age_factor: number;
    breadth_factor: number;
  };
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  symbol: string | null;
  tvl_usd: number;
  mcap_usd: number;
  mcap_tvl: number;
}

export interface Radar {
  model_version: string;
  as_of: string;
  source: string;
  floor_usd: number;
  universe: number;
  watchlist_size: number;
  board_size: number;
  calibration: {
    token_peers: number;
    global_median: number;
    global_p25: number;
    global_p75: number;
    categories: CategoryMultiple[];
  };
  rows: BoardRow[];
  live: LiveRow[];
}

const round = (x: number, places: number) => Math.round(x * 10 ** places) / 10 ** places;

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const cal = calibrate(snapshot.protocols);
  const watch = new Set(snapshot.watchlist);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));

  const scored = snapshot.protocols
    .filter(isPreToken)
    .map((p) => score(p, cal, snapshot.as_of, watch.has(p.slug)));
  // The watchlist is always in, whatever it scores; early rows fill the rest by value.
  const must = scored.filter((s) => s.on_watchlist);
  const early = scored
    .filter((s) => !s.on_watchlist)
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd)
    .slice(0, Math.max(0, BOARD_ROWS - must.length));
  const chosen = [...must, ...early].sort((a, b) => b.implied_value_usd - a.implied_value_usd);

  const board: BoardRow[] = chosen.map((s, i) => ({
    rank: i + 1,
    slug: s.protocol.slug,
    name: s.protocol.name,
    category: s.protocol.category,
    chains: s.protocol.chains,
    tvl_usd: s.protocol.tvl_usd,
    change_7d: s.protocol.change_7d,
    listed_at: s.protocol.listed_at,
    age_days: s.age_days,
    on_watchlist: s.on_watchlist,
    implied_value_usd: s.implied_value_usd,
    band_low_usd: s.band_low_usd,
    band_high_usd: s.band_high_usd,
    confidence: s.confidence,
    model: {
      category_multiple: round(s.multiple, 4),
      multiple_peers: s.multiple_peers,
      growth_factor: round(s.growth_factor, 4),
      age_factor: round(s.age_factor, 4),
      breadth_factor: round(s.breadth_factor, 4),
    },
    farm_steps: farmSteps(s),
  }));

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      symbol: p.symbol,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      mcap_tvl: round(p.mcap_usd! / p.tvl_usd, 4),
    }));

  const radar: Radar = {
    model_version: MODEL_VERSION,
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    universe: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    calibration: {
      token_peers: cal.token_peers,
      global_median: round(cal.global_median, 4),
      global_p25: round(cal.global_p25, 4),
      global_p75: round(cal.global_p75, 4),
      categories: [...cal.by_category.values()]
        .sort((a, b) => b.peers - a.peers)
        .map((c) => ({ ...c, median: round(c.median, 4), p25: round(c.p25, 4), p75: round(c.p75, 4), used: round(c.used, 4), used_low: round(c.used_low, 4), used_high: round(c.used_high, 4) })),
    },
    rows: board,
    live,
  };
  void bySlug;
  return { board, radar };
}

/** The dashboard's data file: one assignment, no network, deterministic bytes. */
export function dataScript(radar: Radar): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

/** Mirror of the gate's board checks, so a bad board fails here, not on the server. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows, gate wants 100-4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let previous = Infinity;
  for (const [i, row] of board.entries()) {
    if (!slugs.has(row.slug)) return `row ${i + 1}: slug ${row.slug} is not in the snapshot`;
    if (seen.has(row.slug)) return `slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `row ${i + 1}: rank ${row.rank} breaks 1..N`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) return `${row.slug}: implied value not a positive whole number`;
    if (row.implied_value_usd > previous) return `${row.slug}: implied value rises as rank ascends`;
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug}: farm_steps count ${row.farm_steps.length}`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `${row.slug}: farm step of ${len} chars`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  }
  if (new Set(board.map((r) => r.implied_value_usd)).size === 1) return 'every implied value is the same';
  return null;
}
