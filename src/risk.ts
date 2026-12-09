import { Holder, Pool, TokenInfo, TokenMarket, num } from './coingecko';

export type Level = 'good' | 'warn' | 'bad' | 'unknown';
export type Check = { id: string; label: string; level: Level; detail: string; weight: number };
export type Verdict = { score: number; level: Level; headline: string; checks: Check[] };

const pct = (n: number) => `${n.toFixed(1)}%`;
export const usd = (n: number | null | undefined) => {
  if (n === null || n === undefined) return 'n/a';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  if (n >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toPrecision(3)}`;
};

/**
 * Turns raw Coingecko onchain data into plain-language checks.
 * Every number shown comes straight from the API response; nothing is invented.
 * Missing data is reported as "unknown" instead of being guessed.
 */
export function assess(info: TokenInfo, market: TokenMarket, pools: Pool[], holders: Holder[] | null): Verdict {
  const checks: Check[] = [];
  const add = (c: Check) => checks.push(c);

  // 1. Mint authority — can the creator print more tokens?
  const mint = (info.mint_authority ?? '').toLowerCase();
  if (mint === 'no') add({ id: 'mint', label: 'Supply is fixed', level: 'good', weight: 2, detail: 'Mint authority is revoked, so no one can print more tokens.' });
  else if (mint) add({ id: 'mint', label: 'Creator can print more', level: 'bad', weight: 3, detail: 'Mint authority is still active. New tokens can dilute holders at any time.' });
  else add({ id: 'mint', label: 'Mint authority', level: 'unknown', weight: 1, detail: 'Not reported for this token.' });

  // 2. Freeze authority — can your tokens be frozen?
  const freeze = (info.freeze_authority ?? '').toLowerCase();
  if (freeze === 'no') add({ id: 'freeze', label: 'Cannot be frozen', level: 'good', weight: 2, detail: 'Freeze authority is revoked, so your tokens cannot be locked.' });
  else if (freeze) add({ id: 'freeze', label: 'Your tokens can be frozen', level: 'bad', weight: 3, detail: 'Freeze authority is active. The issuer could block you from selling.' });
  else add({ id: 'freeze', label: 'Freeze authority', level: 'unknown', weight: 1, detail: 'Not reported for this token.' });

  // 3. Honeypot flag
  if (info.is_honeypot === true) add({ id: 'honeypot', label: 'Honeypot flagged', level: 'bad', weight: 5, detail: 'Coingecko flags this token as a possible honeypot: buying may work, selling may not.' });
  else if (info.is_honeypot === false) add({ id: 'honeypot', label: 'No honeypot flag', level: 'good', weight: 1, detail: 'No honeypot behaviour detected by Coingecko.' });

  // 4. Liquidity — can you actually exit?
  const liq = num(market.total_reserve_in_usd);
  if (liq === null) add({ id: 'liq', label: 'Liquidity', level: 'unknown', weight: 2, detail: 'No pool liquidity reported.' });
  else if (liq < 10_000) add({ id: 'liq', label: 'Very thin liquidity', level: 'bad', weight: 3, detail: `Only ${usd(liq)} in pools. A small sell can move the price a lot.` });
  else if (liq < 100_000) add({ id: 'liq', label: 'Low liquidity', level: 'warn', weight: 2, detail: `${usd(liq)} in pools. Keep position sizes small.` });
  else add({ id: 'liq', label: 'Healthy liquidity', level: 'good', weight: 2, detail: `${usd(liq)} in pools.` });

  // 5. Pool age — brand-new pools are where most rugs happen
  const created = pools.map((p) => (p.pool_created_at ? Date.parse(p.pool_created_at) : NaN)).filter(Number.isFinite);
  if (created.length) {
    const ageH = (Date.now() - Math.min(...created)) / 3.6e6;
    const ageTxt = ageH < 48 ? `${ageH.toFixed(0)} hours` : `${(ageH / 24).toFixed(0)} days`;
    if (ageH < 24) add({ id: 'age', label: 'Brand-new pool', level: 'bad', weight: 2, detail: `Oldest pool is ${ageTxt} old.` });
    else if (ageH < 24 * 7) add({ id: 'age', label: 'Young pool', level: 'warn', weight: 1, detail: `Oldest pool is ${ageTxt} old.` });
    else add({ id: 'age', label: 'Established pool', level: 'good', weight: 1, detail: `Oldest pool is ${ageTxt} old.` });
  }

  // 6. Holder concentration
  let top10: number | null = num(info.holders?.distribution_percentage?.top_10);
  if (top10 === null && holders?.length) top10 = holders.slice(0, 10).reduce((s, h) => s + (num(h.percentage) ?? 0), 0);
  if (top10 === null) add({ id: 'holders', label: 'Holder spread', level: 'unknown', weight: 1, detail: 'Holder distribution not available.' });
  else if (top10 > 50) add({ id: 'holders', label: 'Whales control supply', level: 'bad', weight: 3, detail: `Top 10 wallets hold ${pct(top10)} of supply.` });
  else if (top10 > 30) add({ id: 'holders', label: 'Concentrated holders', level: 'warn', weight: 2, detail: `Top 10 wallets hold ${pct(top10)} of supply.` });
  else add({ id: 'holders', label: 'Well distributed', level: 'good', weight: 2, detail: `Top 10 wallets hold ${pct(top10)} of supply.` });

  // 7. Developer holding
  const dev = num(info.developer_holding_percentage);
  if (dev !== null) {
    if (dev > 10) add({ id: 'dev', label: 'Dev holds a lot', level: 'bad', weight: 2, detail: `Developer wallet holds ${pct(dev)}.` });
    else if (dev > 3) add({ id: 'dev', label: 'Dev holding', level: 'warn', weight: 1, detail: `Developer wallet holds ${pct(dev)}.` });
    else add({ id: 'dev', label: 'Low dev holding', level: 'good', weight: 1, detail: `Developer wallet holds ${pct(dev)}.` });
  }

  // 8. Sell pressure (last 24h, across top pools)
  let buys = 0, sells = 0;
  for (const p of pools) {
    buys += p.transactions?.h24?.buys ?? 0;
    sells += p.transactions?.h24?.sells ?? 0;
  }
  if (buys + sells > 0) {
    const sellShare = (sells / (buys + sells)) * 100;
    if (sellShare > 65) add({ id: 'flow', label: 'Heavy selling', level: 'bad', weight: 2, detail: `${pct(sellShare)} of 24h trades were sells (${sells} sells / ${buys} buys).` });
    else if (sellShare > 55) add({ id: 'flow', label: 'More sellers than buyers', level: 'warn', weight: 1, detail: `${pct(sellShare)} of 24h trades were sells.` });
    else add({ id: 'flow', label: 'Balanced trading', level: 'good', weight: 1, detail: `${buys} buys vs ${sells} sells in 24h.` });
  }

  // 9. Price crash in the last 24h (largest pool)
  const mainPool = [...pools].sort((a, b) => (num(b.reserve_in_usd) ?? 0) - (num(a.reserve_in_usd) ?? 0))[0];
  const ch24 = num(mainPool?.price_change_percentage?.h24);
  if (ch24 !== null) {
    if (ch24 <= -30) add({ id: 'crash', label: 'Price crashing', level: 'bad', weight: 3, detail: `Down ${Math.abs(ch24).toFixed(1)}% in 24 hours.` });
    else if (ch24 >= 200) add({ id: 'crash', label: 'Parabolic pump', level: 'warn', weight: 2, detail: `Up ${ch24.toFixed(0)}% in 24 hours. Late buyers often get dumped on.` });
    else if (Math.abs(ch24) >= 15) add({ id: 'crash', label: 'Very volatile', level: 'warn', weight: 1, detail: `${ch24 > 0 ? '+' : ''}${ch24.toFixed(1)}% in 24 hours.` });
    else add({ id: 'crash', label: 'Stable price', level: 'good', weight: 1, detail: `${ch24 > 0 ? '+' : ''}${ch24.toFixed(1)}% in 24 hours.` });
  }

  // 10. Volume far above liquidity: churn, bots or wash trading
  const vol = num(market.volume_usd?.h24);
  if (vol !== null && liq) {
    const turnover = vol / liq;
    if (turnover > 20) add({ id: 'churn', label: 'Bot-like trading', level: 'bad', weight: 2, detail: `24h volume is ${turnover.toFixed(0)}x the liquidity. Typical of bots or wash trading.` });
    else if (turnover > 5) add({ id: 'churn', label: 'Hot, fast trading', level: 'warn', weight: 1, detail: `24h volume is ${turnover.toFixed(1)}x the liquidity.` });
  }

  // 11. GeckoTerminal trust score
  const gt = num(info.gt_score);
  if (gt !== null) {
    if (gt < 30) add({ id: 'gt', label: 'Low trust score', level: 'bad', weight: 2, detail: `GT Score ${gt.toFixed(0)}/100.` });
    else if (gt < 60) add({ id: 'gt', label: 'Medium trust score', level: 'warn', weight: 1, detail: `GT Score ${gt.toFixed(0)}/100.` });
    else add({ id: 'gt', label: 'High trust score', level: 'good', weight: 2, detail: `GT Score ${gt.toFixed(0)}/100.` });
  }

  // Weighted score: good = full weight, warn = half, bad = 0. Unknowns are excluded.
  const known = checks.filter((c) => c.level !== 'unknown');
  const total = known.reduce((s, c) => s + c.weight, 0);
  const got = known.reduce((s, c) => s + (c.level === 'good' ? c.weight : c.level === 'warn' ? c.weight / 2 : 0), 0);
  let score = total ? Math.round((got / total) * 100) : 0;
  const isBad = (id: string) => checks.some((c) => c.id === id && c.level === 'bad');
  const isWarnOrBad = (id: string) => checks.some((c) => c.id === id && (c.level === 'bad' || c.level === 'warn'));
  // Deal-breakers override the average: one fatal flaw is enough.
  const hardFail = isBad('honeypot') || isBad('freeze') || (isBad('liq') && isBad('age'));
  const badCount = checks.filter((c) => c.level === 'bad').length;
  // A token can only be called lower risk if liquidity is real, the pool is not new, and nothing is badly wrong.
  const capAtCaution = badCount > 0 || isWarnOrBad('liq') || isWarnOrBad('age');
  const level: Level = hardFail || score < 45 || badCount >= 2 ? 'bad' : score < 75 || capAtCaution ? 'warn' : 'good';
  if (level === 'bad' && score > 44) score = 44;
  if (level === 'warn' && score > 74) score = 74;
  const headline =
    level === 'good' ? 'Looks reasonable. Still only risk what you can lose.'
    : level === 'warn' ? 'Proceed with care. Some red flags.'
    : 'High risk. We would not buy this.';

  // Sort: bad first, then warn, then good, then unknown
  const order: Record<Level, number> = { bad: 0, warn: 1, good: 2, unknown: 3 };
  checks.sort((a, b) => order[a.level] - order[b.level]);
  return { score, level, headline, checks };
}

/** Compare a DEX quote with the Coingecko market price. Returns the gap in percent. */
export function priceGap(quotePrice: number, marketPrice: number): number {
  return ((quotePrice - marketPrice) / marketPrice) * 100;
}
