import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderCard, prettyModel, compact, parseColor, spendTier, TIERS, SECTIONS } from '../src/render.js';
import { pickBook } from '../src/books.js';

const stats = {
  range: 'all', sessions: 12, messages: 5000, prompts: 340, responses: 900, activeDays: 20, longestStreak: 6,
  toolCalls: 1500, peakHour: 15, favoriteModel: 'claude-opus-4-5',
  tokens: { input: 1e4, output: 2e6, cacheWrite: 3e5, cacheRead: 9e7 }, tokensTotal: 1e4 + 2e6 + 3e5 + 9e7,
  models: [{ model: 'claude-opus-4-5', output: 1.5e6 }, { model: 'claude-sonnet-4-5', output: 5e5 }],
  topTools: [['Bash', 700], ['Read', 500], ['Edit', 300]],
};
const counts = new Map([['2026-03-10', 4]]);
const now = new Date('2026-03-20T12:00:00');

test('renders a well-formed SVG with every section', () => {
  const svg = renderCard(stats, counts, { name: 'octocat', now });
  assert.match(svg, /^<svg [^>]*width="520"/);
  assert.match(svg, /<\/svg>\n$/);
  for (const s of ['@octocat', 'Top tools', 'Models', 'Tokens', 'Opus 4.5']) assert.ok(svg.includes(s), s);
});

test('escapes user text', () => {
  const svg = renderCard(stats, counts, { title: '<script>&', now });
  assert.ok(!svg.includes('<script>'));
  assert.ok(svg.includes('&#60;script&#62;&#38;'));
});

test('hiding every section still renders', () => {
  const svg = renderCard(stats, counts, { hide: SECTIONS, now });
  assert.match(svg, /<svg /);
  assert.ok(!svg.includes('Top tools'));
});

test('light theme and French labels', () => {
  const svg = renderCard(stats, counts, { theme: 'light', lang: 'fr', now });
  assert.ok(svg.includes('#faf9f5'));
  assert.ok(svg.includes('Outils les plus utilisés'));
});

test('the spend banner only appears when asked for', () => {
  assert.ok(!renderCard(stats, counts, { now }).includes('id="spend"'));
  const svg = renderCard(stats, counts, { now, cost: { usd: 1234.5, period: '30d', days: 30 } });
  assert.ok(svg.includes('id="spend"'));
  assert.ok(svg.includes('$1,235'));
  assert.ok(svg.includes('worth of usage · last 30 days'));
  assert.ok(svg.includes('not the amount paid'));
  assert.ok(svg.includes('EMERALD'));
  assert.ok(renderCard(stats, counts, { now, lang: 'fr', cost: { usd: 25000, period: '30d', days: 30 } }).includes('LÉGENDAIRE'));
  // the tier follows the amount over the chosen window: $6,100 over 12 months is Amethyst
  const year = renderCard(stats, counts, { now, lang: 'fr', cost: { usd: 6100, period: '1y', days: 365 } });
  assert.ok(year.includes('12 derniers mois') && year.includes('pas le montant payé') && year.includes('AMÉTHYSTE'));
});

test('spend tiers climb with the cost', () => {
  assert.deepEqual([0, 24, 25, 100, 250, 500, 1000, 2000, 3500, 5000, 7500, 1e4, 2e4, 5e4, 1e5, 1e7].map((usd) => spendTier(usd).key),
    ['iron', 'iron', 'bronze', 'silver', 'gold', 'platinum', 'emerald', 'sapphire', 'ruby', 'amethyst', 'diamond', 'obsidian', 'legendary', 'mythic', 'cosmic', 'cosmic']);
});

test('every spend tier renders, named in both languages', () => {
  let min = -1;
  for (const tier of TIERS) {
    assert.ok(tier.min > min, `${tier.key} starts above the tier before it`);
    min = tier.min;
    for (const lang of ['en', 'fr']) {
      const svg = renderCard(stats, counts, { now, lang, cost: { usd: tier.min, period: '30d', days: 30 } });
      assert.ok(!svg.includes('UNDEFINED') && !svg.includes('NaN'), `${tier.key} ${lang}`);
    }
    assert.equal(/^#[0-9a-f]{6}$/.test(tier.ink), true);
    if (tier.flow) assert.equal(tier.stops[0], tier.stops.at(-1)); // seamless loop
  }
});

test('the repository chart only appears when asked for', () => {
  const withRepos = { ...stats, repos: [{ repo: 'alpha', tokens: 6e7 }, { repo: 'beta', tokens: 2e7 }, { repo: '<b>', tokens: 1e7 }, { repo: 'd', tokens: 4 }, { repo: 'e', tokens: 3 }, { repo: 'sixth', tokens: 2 }] };
  assert.ok(!renderCard(withRepos, counts, { now }).includes('Top repositories'));
  const svg = renderCard(withRepos, counts, { now, repos: {} });
  assert.ok(svg.includes('Top repositories') && svg.includes('>alpha<') && svg.includes('>60M<'));
  assert.ok(svg.includes('&#60;b&#62;') && !svg.includes('<b>')); // names are escaped
  assert.ok(!svg.includes('>sixth<')); // top 5 only
  assert.ok(!svg.includes('NaN'));
  const fr = renderCard(withRepos, counts, { now, lang: 'fr', repos: { exclude: ['alpha'] } });
  assert.ok(fr.includes('Dépôts principaux') && !fr.includes('>alpha<') && fr.includes('>sixth<'));
  // nothing to show: no empty section
  assert.ok(!renderCard(stats, counts, { now, repos: {} }).includes('Top repositories'));
});

test('helpers', () => {
  assert.equal(prettyModel('claude-sonnet-4-5-20250929'), 'Sonnet 4.5');
  assert.equal(prettyModel(null), '—');
  assert.equal(compact(999), '999');
  assert.equal(compact(1500), '1.5k');
  assert.equal(compact(2_000_000), '2M');
  assert.equal(parseColor('D97757'), '#d97757');
  assert.equal(parseColor('#abc'), '#abc');
  assert.equal(parseColor('red'), null);
});

test('book scale picks the largest book that fits 10 times', () => {
  assert.equal(pickBook(0).en, 'The Great Gatsby');
  const b = pickBook(12 * 481_103 * 1.3);
  assert.equal(b.en, 'The Lord of the Rings');
  assert.ok(b.ratio >= 10);
});
