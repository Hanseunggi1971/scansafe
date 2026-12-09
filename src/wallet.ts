import { transact, Web3MobileWallet } from '@solana-mobile/mobile-wallet-adapter-protocol-web3js';
import { Connection, PublicKey, VersionedTransaction } from '@solana/web3.js';
import { Buffer } from 'buffer';

// Several public RPCs: some mobile carriers' DNS cannot resolve one or another, so we fall back in order.
export const RPCS = [
  'https://solana-rpc.publicnode.com',
  'https://api.mainnet-beta.solana.com',
  'https://solana.drpc.org',
  'https://mainnet.helius-rpc.com/?api-key=public',
];
let rpcIndex = 0;
export let connection = new Connection(RPCS[0], 'confirmed');

/** Runs an RPC call, switching to the next public endpoint if the current one is unreachable. */
export async function withRpc<T>(fn: (c: Connection) => Promise<T>): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < RPCS.length; i++) {
    try {
      return await fn(connection);
    } catch (e) {
      lastErr = e;
      rpcIndex = (rpcIndex + 1) % RPCS.length;
      connection = new Connection(RPCS[rpcIndex], 'confirmed');
    }
  }
  throw lastErr instanceof Error ? new Error(`Could not reach Solana (${lastErr.message.slice(0, 80)})`) : new Error('Could not reach Solana');
}
export const SOL_MINT = 'So11111111111111111111111111111111111111112';

const APP_IDENTITY = { name: 'ScanSafe', uri: 'https://github.com/Hanseunggi1971/scansafe', icon: 'favicon.ico' };

let authToken: string | undefined;

async function authorize(wallet: Web3MobileWallet): Promise<PublicKey> {
  const res = await wallet.authorize({ chain: 'solana:mainnet', identity: APP_IDENTITY, auth_token: authToken });
  authToken = res.auth_token;
  return new PublicKey(Buffer.from(res.accounts[0].address, 'base64'));
}

/** Opens the user's wallet (Phantom, Solflare, Seed Vault…) through Mobile Wallet Adapter. */
export async function connectWallet(): Promise<PublicKey> {
  return transact(authorize);
}

export type Holding = { mint: string; amount: number };

/** Reads the SPL token balances of a wallet. Tries Solana RPC first, then Jupiter's holdings API. */
export async function getHoldings(owner: PublicKey): Promise<Holding[]> {
  try {
    return await getHoldingsRpc(owner);
  } catch (rpcErr) {
    try {
      return await getHoldingsJupiter(owner);
    } catch {
      throw rpcErr;
    }
  }
}

async function getHoldingsRpc(owner: PublicKey): Promise<Holding[]> {
  const programs = [
    new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'),
    new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'),
  ];
  const out: Holding[] = [];
  for (const programId of programs) {
    const r = await withRpc((c) => c.getParsedTokenAccountsByOwner(owner, { programId }));
    for (const a of r.value) {
      const info: any = a.account.data.parsed?.info;
      const amount = Number(info?.tokenAmount?.uiAmount ?? 0);
      if (amount > 0) out.push({ mint: info.mint, amount });
    }
  }
  return out;
}

async function getHoldingsJupiter(owner: PublicKey): Promise<Holding[]> {
  const r = await fetch(`https://lite-api.jup.ag/ultra/v1/holdings/${owner.toBase58()}`);
  if (!r.ok) throw new Error(`Jupiter holdings ${r.status}`);
  const j = await r.json();
  const out: Holding[] = [];
  for (const [mint, accounts] of Object.entries<any>(j.tokens ?? {})) {
    const list = Array.isArray(accounts) ? accounts : [accounts];
    const amount = list.reduce((sum: number, a: any) => sum + Number(a?.uiAmount ?? 0), 0);
    if (amount > 0) out.push({ mint, amount });
  }
  return out;
}

export type Quote = { outAmount: number; inAmount: number; priceImpactPct: number; raw: any };

/** Gets a Jupiter swap quote: spend `solAmount` SOL to buy `outputMint`. */
export async function getQuote(outputMint: string, solAmount: number, outDecimals: number): Promise<Quote> {
  const lamports = Math.round(solAmount * 1e9);
  const url = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${SOL_MINT}&outputMint=${outputMint}&amount=${lamports}&slippageBps=100`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`No route found (Jupiter ${r.status})`);
  const q = await r.json();
  return { inAmount: Number(q.inAmount) / 1e9, outAmount: Number(q.outAmount) / 10 ** outDecimals, priceImpactPct: Number(q.priceImpactPct) * 100, raw: q };
}

/** Builds the swap with Jupiter, then asks the wallet to sign and send it. Returns the signature. */
export async function executeSwap(quote: Quote): Promise<string> {
  return transact(async (wallet) => {
    const owner = await authorize(wallet);
    const r = await fetch('https://lite-api.jup.ag/swap/v1/swap', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ quoteResponse: quote.raw, userPublicKey: owner.toBase58(), dynamicComputeUnitLimit: true }),
    });
    if (!r.ok) throw new Error(`Swap build failed (Jupiter ${r.status})`);
    const { swapTransaction } = await r.json();
    const tx = VersionedTransaction.deserialize(Buffer.from(swapTransaction, 'base64'));
    const [sig] = await wallet.signAndSendTransactions({ transactions: [tx] });
    return sig;
  });
}

/** Signs a short "I checked this token" note with the wallet — a verifiable scan receipt. */
export async function signScanReceipt(text: string): Promise<{ address: string; signature: string }> {
  return transact(async (wallet) => {
    const owner = await authorize(wallet);
    const [signed] = await wallet.signMessages({ addresses: [owner.toBase58()], payloads: [new Uint8Array(Buffer.from(text, 'utf8'))] });
    const sig = Buffer.from(signed.slice(signed.length - 64)).toString('base64');
    return { address: owner.toBase58(), signature: sig };
  });
}

export async function getMintDecimals(mint: string): Promise<number> {
  const r = await withRpc((c) => c.getParsedAccountInfo(new PublicKey(mint)));
  const d = (r.value?.data as any)?.parsed?.info?.decimals;
  return typeof d === 'number' ? d : 9;
}

export function isSolanaAddress(s: string): boolean {
  try {
    new PublicKey(s);
    return s.length >= 32 && s.length <= 44;
  } catch {
    return false;
  }
}

/** Pulls a token address out of a scanned QR (plain address, solana: URI, or a URL that contains one). */
export function extractAddress(text: string): string | null {
  const t = text.trim();
  if (isSolanaAddress(t)) return t;
  const m = t.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/g) ?? [];
  return m.find(isSolanaAddress) ?? null;
}
