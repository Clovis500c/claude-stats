// Estimates what Claude Code usage would cost at Anthropic API list prices,
// the same way Claude Code's own cost display does. On a Pro/Max plan this is
// the API value of the usage, not what the subscription costs.

// USD per million tokens. Cache writes are priced from `input` (1.25x for the
// 5-minute cache, 2x for the 1-hour cache); cache reads have their own rate.
// Most specific patterns first: the first match wins.
// `long` holds the higher prices a model charges for a request whose prompt
// (input, cache writes and cache reads together) is over `over` tokens.
// Source: https://platform.claude.com/docs/en/about-claude/pricing
const PRICES = [
  [/^(fable|mythos)-5-2/, { input: 8, output: 40, cacheRead: 0.2 }],
  [/^(fable|mythos)-5-1/, { input: 10, output: 50, cacheRead: 0.25 }],
  [/^(fable|mythos)-5/, { input: 10, output: 50, cacheRead: 1 }],
  [/^opus-5-5/, { input: 4, output: 20, cacheRead: 0.2 }],
  [/^opus-(5|4-[5-9])/, { input: 5, output: 25, cacheRead: 0.5 }],
  [/^opus-4/, { input: 15, output: 75, cacheRead: 1.5 }],
  [/^(3-opus|opus-3)/, { input: 15, output: 75, cacheRead: 1.5 }],
  [/^sonnet-5-5/, { input: 2, output: 10, cacheRead: 0.1 }],
  [/^sonnet-5/, { input: 2, output: 10, cacheRead: 0.2 }],
  [/^(sonnet-4|3-7-sonnet|3-5-sonnet)/, { input: 3, output: 15, cacheRead: 0.3 }],
  [/^haiku-5-5/, { input: 0.1, output: 0.5, cacheRead: 0.01, long: { over: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05 } }],
  [/^haiku-4/, { input: 1, output: 5, cacheRead: 0.1 }],
  [/^(3-5-haiku|haiku-3-5)/, { input: 0.8, output: 4, cacheRead: 0.08 }],
  [/^(3-haiku|haiku-3)/, { input: 0.25, output: 1.25, cacheRead: 0.03 }],
];

const WEB_SEARCH = 10 / 1000; // $10 per 1,000 searches
const FAST_MULTIPLIER = 2; // fast mode is priced at twice the standard rates

// "us.anthropic.claude-opus-4-8[1m]" → "opus-4-8"
export function priceFor(model) {
  const id = String(model || '').toLowerCase()
    .replace(/\[.*\]$/, '')
    .replace(/^.*claude-/, '')
    .replace(/[@-]\d{8}$/, '');
  return PRICES.find(([re]) => re.test(id))?.[1] ?? null;
}

// Cost of one response in USD, or null when the model has no known price.
export function responseCost({ model, usage: u, speed, webSearches = 0 }) {
  let p = priceFor(model);
  if (!p) return null;
  // Each request is priced on its own: over the threshold, every token of it pays the higher prices.
  if (p.long && (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) > p.long.over) p = p.long;
  // Older transcripts only have the cache-write total: price it as 5-minute writes.
  const w1h = u.cache_write_1h ?? 0;
  const w5m = u.cache_write_5m ?? Math.max(0, u.cache_creation_input_tokens - w1h);
  const tokens =
    u.input_tokens * p.input +
    w5m * p.input * 1.25 +
    w1h * p.input * 2 +
    u.cache_read_input_tokens * p.cacheRead +
    u.output_tokens * p.output;
  return (tokens / 1e6) * (speed === 'fast' ? FAST_MULTIPLIER : 1) + webSearches * WEB_SEARCH;
}

// Spend windows. Months are calendar months, so "last 5 months" is exactly that.
export const COST_PERIODS = { '30d': { days: 30 }, '5m': { months: 5 }, '1y': { months: 12 } };

// Start of a window ending at `now`; a day missing in the target month clamps to its last day.
function periodStart(now, { days, months }) {
  if (!months) return new Date(now.getTime() - days * 86400000);
  const d = new Date(now);
  d.setDate(1);
  d.setMonth(d.getMonth() - months);
  d.setDate(Math.min(now.getDate(), new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d;
}

// Total over the period, subagents included (they are billed too).
export function totalCost({ responses }, { period = '30d', now = new Date() } = {}) {
  const since = periodStart(now, COST_PERIODS[period] ?? COST_PERIODS['30d']).getTime();
  let usd = 0, unpriced = 0;
  for (const r of responses) {
    if (r.ts.getTime() < since || r.ts > now) continue;
    const c = responseCost(r);
    if (c == null) unpriced++;
    else usd += c;
  }
  return { usd, period, days: Math.round((now.getTime() - since) / 86400000), unpriced };
}
