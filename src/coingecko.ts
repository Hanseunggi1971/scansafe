// Thin client for the Coingecko API (onchain / GeckoTerminal data).
// The app never holds an API key: every call goes through our small proxy (see /proxy),
// which adds the key on the server and only forwards the read-only onchain endpoints we use.

const BASE: string = process.env.EXPO_PUBLIC_API_BASE ?? 'https://scansafe-proxy.vercel.app/api/v3';
const HEADER: Record<string, string> = {};
export const NETWORK = 'solana';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** fetch with retries: right after switching back from the wallet app, Android can briefly fail DNS lookups. */
async function fetchRetry(url: string, init: RequestInit, tries = 4): Promise<Response> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, init);
      if (res.status >= 500 && i < tries - 1) { await sleep(700 * (i + 1)); continue; }
      return res;
    } catch (e) {
      last = e;
      await sleep(700 * (i + 1));
    }
  }
  throw new Error(`Network unavailable, please try again (${last instanceof Error ? last.message.slice(0, 60) : 'no connection'})`);
}

async function get<T = any>(path: string): Promise<T> {
  const res = await fetchRetry(`${BASE}${path}`, { headers: { accept: 'application/json', ...HEADER } });
  if (!res.ok) throw new ApiError(res.status, `Coingecko ${res.status} on ${path.split('?')[0]}`);
  return res.json() as Promise<T>;
}

export type TokenInfo = {
  address: string;
  name: string;
  symbol: string;
  image_url?: string | null;
  gt_score?: number | null;
  gt_verified?: boolean;
  holders?: { count?: number | null; distribution_percentage?: Record<string, string | null> | null } | null;
  mint_authority?: string | null;
  freeze_authority?: string | null;
  is_honeypot?: boolean | string | null;
  developer_holding_percentage?: string | null;
  launchpad_details?: { graduation_percentage?: number; completed?: boolean } | null;
  websites?: string[];
  twitter_handle?: string | null;
};

export type TokenMarket = {
  price_usd?: string | null;
  fdv_usd?: string | null;
  market_cap_usd?: string | null;
  total_reserve_in_usd?: string | null;
  volume_usd?: { h24?: string | null } | null;
};

export type Pool = {
  address: string;
  name: string;
  pool_created_at?: string | null;
  reserve_in_usd?: string | null;
  base_token_price_usd?: string | null;
  price_change_percentage?: Record<string, string | null> | null;
  transactions?: Record<string, { buys?: number; sells?: number; buyers?: number; sellers?: number }> | null;
  volume_usd?: Record<string, string | null> | null;
};

export type Holder = { rank: number; address: string; label: string | null; percentage: string; value: string };

export async function getTokenInfo(address: string): Promise<TokenInfo> {
  const j = await get(`/onchain/networks/${NETWORK}/tokens/${address}/info`);
  return j.data.attributes;
}

export async function getTokenMarket(address: string): Promise<{ market: TokenMarket; pools: Pool[] }> {
  const j = await get(`/onchain/networks/${NETWORK}/tokens/${address}?include=top_pools`);
  const pools: Pool[] = (j.included ?? []).filter((x: any) => x.type === 'pool').map((x: any) => x.attributes);
  return { market: j.data.attributes, pools };
}

export async function getTopHolders(address: string, n = 20): Promise<Holder[]> {
  const j = await get(`/onchain/networks/${NETWORK}/tokens/${address}/top_holders?holders=${n}`);
  return j.data.attributes.holders ?? [];
}

export type TrendingPool = { tokenAddress: string; name: string; priceChange24h: number | null; reserveUsd: number };

export async function getTrendingPools(): Promise<TrendingPool[]> {
  const j = await get(`/onchain/networks/${NETWORK}/trending_pools?include=base_token`);
  return (j.data ?? []).map((p: any) => ({
    tokenAddress: String(p.relationships?.base_token?.data?.id ?? '').replace(`${NETWORK}_`, ''),
    name: p.attributes.name,
    priceChange24h: num(p.attributes.price_change_percentage?.h24),
    reserveUsd: num(p.attributes.reserve_in_usd) ?? 0,
  }));
}

/** Batch market data for many tokens (used by the wallet check). Max 30 per call. */
export async function getTokensMulti(addresses: string[]): Promise<Record<string, { name: string; symbol: string; price: number | null; reserve: number | null }>> {
  const out: Record<string, any> = {};
  for (let i = 0; i < addresses.length; i += 30) {
    const chunk = addresses.slice(i, i + 30);
    const j = await get(`/onchain/networks/${NETWORK}/tokens/multi/${chunk.join(',')}`);
    for (const t of j.data ?? []) {
      const a = t.attributes;
      out[a.address] = { name: a.name, symbol: a.symbol, price: num(a.price_usd), reserve: num(a.total_reserve_in_usd) };
    }
  }
  return out;
}

export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export type WalletBalance = {
  address: string; name: string; symbol: string; tokenType: string;
  balance: number | null; valueUsd: number | null; reserveUsd: number | null; change24h: number | null;
};

/** All tokens a Solana wallet holds, with USD value and liquidity, in one call (Analyst plan). */
export async function getWalletBalances(wallet: string): Promise<{ totalUsd: number | null; balances: WalletBalance[] }> {
  const j = await get(`/onchain/wallets/${wallet}/balances?networks=${NETWORK}&per_page=100`);
  const a = j.data.attributes;
  const balances: WalletBalance[] = (a.balances ?? []).map((b: any) => ({
    address: b.address, name: b.name ?? 'Unknown token', symbol: b.symbol ?? '?', tokenType: b.token_type,
    balance: num(b.balance) ?? (num(b.balance_raw) !== null && typeof b.decimals === 'number' ? Number(b.balance_raw) / 10 ** b.decimals : null),
    valueUsd: num(b.value_usd), reserveUsd: num(b.total_reserve_in_usd), change24h: num(b.h24_price_change_percentage),
  }));
  return { totalUsd: num(a.total_value_usd), balances };
}

export const hasProKey = true;
