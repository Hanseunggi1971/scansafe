// ScanSafe proxy: adds the Coingecko API key on the server, so the Android app never ships a key.
// Only GET requests to the read-only onchain endpoints the app uses are forwarded.

const UPSTREAM = 'https://pro-api.coingecko.com/api/v3';
const ALLOWED = [
  /^onchain\/networks\/solana\/trending_pools$/,
  /^onchain\/networks\/solana\/tokens\/[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  /^onchain\/networks\/solana\/tokens\/[1-9A-HJ-NP-Za-km-z]{32,44}\/info$/,
  /^onchain\/networks\/solana\/tokens\/[1-9A-HJ-NP-Za-km-z]{32,44}\/top_holders$/,
  /^onchain\/networks\/solana\/tokens\/multi\/[1-9A-HJ-NP-Za-km-z,]{32,1400}$/,
  /^onchain\/wallets\/[1-9A-HJ-NP-Za-km-z]{32,44}\/balances$/,
];
const ALLOWED_PARAMS = new Set(['include', 'holders', 'networks', 'per_page', 'page']);

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });
  const key = process.env.COINGECKO_API_KEY;
  if (!key) return res.status(500).json({ error: 'Proxy is not configured' });

  const path = String(req.query.path ?? '').replace(/^\/+/, '');
  if (!ALLOWED.some((re) => re.test(path))) return res.status(404).json({ error: 'Not an allowed endpoint' });

  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(req.query)) {
    if (ALLOWED_PARAMS.has(k)) qs.set(k, String(v).slice(0, 200));
  }
  const url = `${UPSTREAM}/${path}${qs.size ? `?${qs}` : ''}`;

  try {
    const upstream = await fetch(url, { headers: { accept: 'application/json', 'x-cg-pro-api-key': key } });
    const body = await upstream.text();
    res.setHeader('content-type', 'application/json');
    // Short shared cache: identical requests from many phones cost one upstream call.
    res.setHeader('cache-control', upstream.ok ? 'public, s-maxage=30, stale-while-revalidate=60' : 'no-store');
    return res.status(upstream.status).send(body);
  } catch {
    return res.status(502).json({ error: 'Upstream unreachable' });
  }
}
