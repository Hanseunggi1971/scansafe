import { StatusBar } from 'expo-status-bar';
import { CameraView, useCameraPermissions } from 'expo-camera';
import Clipboard from '@react-native-clipboard/clipboard';
import { useMobileWallet } from '@wallet-ui/react-native-web3js';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { PublicKey } from '@solana/web3.js';
import { Buffer } from 'buffer';
import {
  ApiError, getTokenInfo, getWalletBalances, getTokenMarket, getTokensMulti, getTopHolders, getTrendingPools, hasProKey, num, Pool, TokenInfo, TokenMarket, TrendingPool,
} from '@/src/coingecko';
import { assess, Level, priceGap, usd, Verdict } from '@/src/risk';
import {
  buildSwapTransaction, extractAddress, getHoldings, getMintDecimals, getQuote, isSolanaAddress, Quote,
} from '@/src/wallet';

type Screen = { name: 'home' } | { name: 'scan' } | { name: 'report'; address: string } | { name: 'wallet' };

const C = {
  bg: '#0B0F17', card: '#141B26', line: '#222C3B', text: '#E8EDF5', dim: '#8A97AB', accent: '#14F195', purple: '#9945FF',
  good: '#22C55E', warn: '#F59E0B', bad: '#EF4444', unknown: '#64748B',
};
const levelColor = (l: Level) => C[l];
const levelIcon = (l: Level) => (l === 'good' ? '✓' : l === 'warn' ? '!' : l === 'bad' ? '✕' : '?');

export function ScanSafeApp() {
  const [screen, setScreen] = useState<Screen>({ name: 'home' });
  const mw = useMobileWallet();
  const wallet = mw.account?.publicKey ?? null;
  const go = (s: Screen) => setScreen(s);

  return (
    <SafeAreaView style={s.root}>
      <StatusBar style="light" />
      <View style={s.topbar}>
        <Pressable onPress={() => go({ name: 'home' })}>
          <Text style={s.logo}>Scan<Text style={{ color: C.accent }}>Safe</Text></Text>
        </Pressable>
        <Pressable style={s.walletPill} onPress={() => go({ name: 'wallet' })}>
          <Text style={s.walletPillText}>{wallet ? short(wallet.toBase58()) : 'My wallet'}</Text>
        </Pressable>
      </View>
      {screen.name === 'home' && <Home onScan={() => go({ name: 'scan' })} onOpen={(a) => go({ name: 'report', address: a })} />}
      {screen.name === 'scan' && <Scanner onBack={() => go({ name: 'home' })} onFound={(a) => go({ name: 'report', address: a })} />}
      {screen.name === 'report' && <Report address={screen.address} onBack={() => go({ name: 'home' })} />}
      {screen.name === 'wallet' && <Wallet wallet={wallet} onConnect={async () => { await mw.connect(); }} onDisconnect={async () => { await mw.disconnect(); }} onOpen={(a) => go({ name: 'report', address: a })} />}
    </SafeAreaView>
  );
}

/* ---------------- Home ---------------- */
function Home({ onScan, onOpen }: { onScan: () => void; onOpen: (a: string) => void }) {
  const [input, setInput] = useState('');
  const [trending, setTrending] = useState<TrendingPool[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      setTrending(await getTrendingPools());
      setErr(null);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setRefreshing(false);
    }
  }, []);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  const submit = (v = input) => {
    const a = extractAddress(v);
    if (a) onOpen(a);
    else setErr('That does not look like a Solana token address.');
  };

  return (
    <ScrollView contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} tintColor={C.accent} />}>
      <Text style={s.h1}>Scan before you buy.</Text>
      <Text style={s.sub}>Point at a token QR or paste an address. Get a plain-language safety check in seconds.</Text>

      <Pressable style={s.bigBtn} onPress={onScan}>
        <Text style={s.bigBtnIcon}>⌖</Text>
        <Text style={s.bigBtnText}>Scan token QR</Text>
      </Pressable>

      <View style={s.row}>
        <TextInput
          style={s.input} value={input} onChangeText={setInput} placeholder="Paste token address" placeholderTextColor={C.dim}
          autoCapitalize="none" autoCorrect={false} onSubmitEditing={() => submit()}
        />
        <Pressable style={s.smallBtn} onPress={async () => { const t = (await Clipboard.getString()).trim(); if (!t) { setErr('Clipboard is empty. Copy a token address first.'); return; } setInput(t); submit(t); }}>
          <Text style={s.smallBtnText}>Paste</Text>
        </Pressable>
      </View>
      <Pressable style={[s.btn, { marginTop: 8 }]} onPress={() => submit()}><Text style={s.btnText}>Check token</Text></Pressable>
      {err && <Text style={s.err}>{err}</Text>}

      <Text style={s.h2}>Trending on Solana right now</Text>
      <Text style={s.dim}>Tap one to see how safe it is.</Text>
      {!trending && !err && <ActivityIndicator color={C.accent} style={{ marginTop: 16 }} />}
      {trending?.slice(0, 12).map((t) => (
        <Pressable key={t.tokenAddress + t.name} style={s.listItem} onPress={() => isSolanaAddress(t.tokenAddress) && onOpen(t.tokenAddress)}>
          <Text style={s.listTitle} numberOfLines={1}>{t.name}</Text>
          <Text style={[s.listRight, { color: (t.priceChange24h ?? 0) >= 0 ? C.good : C.bad }]}>
            {t.priceChange24h === null ? '' : `${t.priceChange24h > 0 ? '+' : ''}${t.priceChange24h.toFixed(1)}%`}
          </Text>
        </Pressable>
      ))}
      <Attribution />
    </ScrollView>
  );
}

/* ---------------- Scanner ---------------- */
function Scanner({ onBack, onFound }: { onBack: () => void; onFound: (a: string) => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const [hint, setHint] = useState('Point the camera at a token QR code');
  const done = useRef(false);

  if (!permission) return <View style={s.center}><ActivityIndicator color={C.accent} /></View>;
  if (!permission.granted) {
    return (
      <View style={[s.center, s.pad]}>
        <Text style={s.sub}>ScanSafe needs the camera to read token QR codes.</Text>
        <Pressable style={s.btn} onPress={requestPermission}><Text style={s.btnText}>Allow camera</Text></Pressable>
        <Pressable onPress={onBack}><Text style={[s.link, { marginTop: 16 }]}>Back</Text></Pressable>
      </View>
    );
  }
  return (
    <View style={{ flex: 1 }}>
      <CameraView
        style={{ flex: 1 }}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={({ data }) => {
          if (done.current) return;
          const a = extractAddress(data);
          if (a) { done.current = true; onFound(a); } else setHint('QR found, but no Solana address in it');
        }}
      />
      <View style={s.scanOverlay}>
        <View style={s.scanFrame} />
        <Text style={s.scanHint}>{hint}</Text>
        <Pressable style={[s.btn, { marginTop: 16, alignSelf: 'center', paddingHorizontal: 32 }]} onPress={onBack}><Text style={s.btnText}>Cancel</Text></Pressable>
      </View>
    </View>
  );
}

/* ---------------- Report ---------------- */
type ReportData = { info: TokenInfo; market: TokenMarket; pools: Pool[]; verdict: Verdict; holdersNote?: string };

function Report({ address, onBack }: { address: string; onBack: () => void }) {
  const mw = useMobileWallet();
  const [data, setData] = useState<ReportData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [info, { market, pools }] = await Promise.all([getTokenInfo(address), getTokenMarket(address)]);
        let holders = null;
        let holdersNote: string | undefined;
        try { holders = await getTopHolders(address); } catch (e) { if (e instanceof ApiError) holdersNote = 'Top holder list needs a Coingecko Analyst key.'; }
        if (alive) setData({ info, market, pools, verdict: assess(info, market, pools, holders), holdersNote });
      } catch (e: any) {
        if (alive) setErr(e instanceof ApiError && e.status === 404 ? 'Coingecko has no onchain data for this address yet. Treat it as unknown and high risk.' : e.message);
      }
    })();
    return () => { alive = false; };
  }, [address]);

  if (err) return <View style={[s.pad, { flex: 1 }]}><Text style={s.err}>{err}</Text><Pressable style={s.btn} onPress={onBack}><Text style={s.btnText}>Back</Text></Pressable></View>;
  if (!data) return <View style={s.center}><ActivityIndicator color={C.accent} size="large" /><Text style={[s.dim, { marginTop: 12 }]}>Checking {short(address)}…</Text></View>;

  const { info, market, verdict } = data;
  const price = num(market.price_usd);
  return (
    <ScrollView contentContainerStyle={s.pad}>
      <Pressable onPress={onBack}><Text style={s.link}>‹ Back</Text></Pressable>
      <Text style={s.h1} numberOfLines={1}>{info.name} <Text style={s.dim}>{info.symbol}</Text></Text>
      <Text style={s.dim} selectable>{address}</Text>

      <View style={[s.verdict, { borderColor: levelColor(verdict.level) }]}>
        <Text style={[s.score, { color: levelColor(verdict.level) }]}>{verdict.score}</Text>
        <View style={{ flex: 1 }}>
          <Text style={[s.verdictLevel, { color: levelColor(verdict.level) }]}>
            {verdict.level === 'good' ? 'LOWER RISK' : verdict.level === 'warn' ? 'CAUTION' : 'HIGH RISK'}
          </Text>
          <Text style={s.verdictText}>{verdict.headline}</Text>
        </View>
      </View>

      <View style={s.statsRow}>
        <Stat label="Price" value={usd(price)} />
        <Stat label="Liquidity" value={usd(num(market.total_reserve_in_usd))} />
        <Stat label="24h volume" value={usd(num(market.volume_usd?.h24))} />
      </View>

      <Text style={s.h2}>Why</Text>
      {verdict.checks.map((c) => (
        <View key={c.id} style={s.check}>
          <Text style={[s.checkIcon, { backgroundColor: levelColor(c.level) }]}>{levelIcon(c.level)}</Text>
          <View style={{ flex: 1 }}>
            <Text style={s.checkLabel}>{c.label}</Text>
            <Text style={s.checkDetail}>{c.detail}</Text>
          </View>
        </View>
      ))}
      {data.holdersNote && <Text style={s.dim}>{data.holdersNote}</Text>}

      <SafeBuy address={address} price={price} verdict={verdict} decimals={(info as any).decimals} />

      <Pressable
        style={[s.btnOutline, { marginTop: 12 }]}
        onPress={async () => {
          try {
            const text = `ScanSafe receipt\nToken: ${address}\nScore: ${verdict.score}/100 (${verdict.level})\nTime: ${new Date().toISOString()}`;
            const account = mw.account ?? (await mw.connect());
            const signed = await mw.signMessages(new TextEncoder().encode(text));
            const sig = Buffer.from(signed.slice(signed.length - 64)).toString('base64');
            setReceipt(`Signed by ${short(account.publicKey.toBase58())} · ${sig.slice(0, 16)}…`);
          } catch (e: any) { setReceipt(`Not signed: ${e.message}`); }
        }}
      >
        <Text style={s.btnOutlineText}>Sign a scan receipt with my wallet</Text>
      </Pressable>
      {receipt && <Text style={[s.dim, { marginTop: 6 }]}>{receipt}</Text>}

      <Pressable onPress={() => Linking.openURL(`https://www.geckoterminal.com/solana/tokens/${address}`)}>
        <Text style={[s.link, { marginTop: 16 }]}>Open on GeckoTerminal ›</Text>
      </Pressable>
      <Attribution />
    </ScrollView>
  );
}

/** Quote via Jupiter, compare with the Coingecko price, and block the trade if the gap or risk is too high. */
function SafeBuy({ address, price, verdict, decimals }: { address: string; price: number | null; verdict: Verdict; decimals?: number }) {
  const mw = useMobileWallet();
  const [amount, setAmount] = useState('0.01');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [gap, setGap] = useState<number | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const blockedByRisk = verdict.level === 'bad';

  const check = async () => {
    setBusy(true); setStatus(null); setQuote(null); setGap(null);
    try {
      const sol = Number(amount);
      if (!(sol > 0)) throw new Error('Enter an amount of SOL');
      const [dec, solPrice] = await Promise.all([decimals ?? getMintDecimals(address), getTokenMarket('So11111111111111111111111111111111111111112')]);
      const q = await getQuote(address, sol, dec);
      setQuote(q);
      const sp = num(solPrice.market.price_usd);
      if (price && sp && q.outAmount > 0) setGap(priceGap((q.inAmount * sp) / q.outAmount, price));
    } catch (e: any) { setStatus(e.message); } finally { setBusy(false); }
  };

  const tooWide = gap !== null && Math.abs(gap) > 3;
  return (
    <View style={s.card}>
      <Text style={s.h3}>Safe Buy</Text>
      <Text style={s.dim}>Gets a Jupiter quote and checks it against the Coingecko market price before you sign.</Text>
      <View style={[s.row, { marginTop: 10 }]}>
        <TextInput style={[s.input, { flex: 1 }]} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
        <Text style={[s.sub, { marginLeft: 8, marginBottom: 0 }]}>SOL</Text>
        <Pressable style={[s.smallBtn, { marginLeft: 8 }]} onPress={check}><Text style={s.smallBtnText}>Quote</Text></Pressable>
      </View>
      {busy && <ActivityIndicator color={C.accent} style={{ marginTop: 8 }} />}
      {quote && (
        <View style={{ marginTop: 10 }}>
          <Text style={s.checkDetail}>You get ≈ {quote.outAmount.toLocaleString(undefined, { maximumFractionDigits: 4 })} tokens · price impact {quote.priceImpactPct.toFixed(2)}%</Text>
          {gap !== null && (
            <Text style={[s.checkDetail, { color: tooWide ? C.bad : C.good }]}>
              Quote vs Coingecko price: {gap > 0 ? '+' : ''}{gap.toFixed(2)}% {tooWide ? '— too far from market, blocked' : '— in line with market'}
            </Text>
          )}
          {blockedByRisk && <Text style={[s.checkDetail, { color: C.bad }]}>Blocked: this token scored HIGH RISK.</Text>}
          <Pressable
            disabled={blockedByRisk || tooWide}
            style={[s.btn, { marginTop: 10, opacity: blockedByRisk || tooWide ? 0.4 : 1 }]}
            onPress={async () => {
              setBusy(true);
              try {
                const account = mw.account ?? (await mw.connect());
                const tx = await buildSwapTransaction(quote, account.publicKey);
                const { context: { slot } } = await mw.connection.getLatestBlockhashAndContext();
                const sig = await mw.signAndSendTransactions(tx, slot);
                setStatus(`Sent ✓ ${short(String(sig))}`);
              } catch (e: any) { setStatus(e.message); } finally { setBusy(false); }
            }}
          >
            <Text style={s.btnText}>Buy with wallet</Text>
          </Pressable>
        </View>
      )}
      {status && <Text style={[s.dim, { marginTop: 8 }]}>{status}</Text>}
    </View>
  );
}

/* ---------------- Wallet ---------------- */
type Row = { mint: string; amount: number; name: string; symbol: string; valueUsd: number | null; reserve: number | null };

function Wallet({ wallet, onConnect, onDisconnect, onOpen }: { wallet: PublicKey | null; onConnect: () => Promise<void>; onDisconnect: () => Promise<void>; onOpen: (a: string) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [total, setTotal] = useState<number | null>(null);
  const load = useCallback(async (w: PublicKey) => {
    setBusy(true); setErr(null);
    try {
      // 1st choice: Coingecko wallet balances (one call, includes value and liquidity).
      const cg = await getWalletBalances(w.toBase58());
      setTotal(cg.totalUsd);
      setRows(cg.balances.filter((b) => b.tokenType !== 'native').map((b) => ({
        mint: b.address, amount: b.balance ?? 0, name: b.name, symbol: b.symbol, valueUsd: b.valueUsd, reserve: b.reserveUsd,
      })));
    } catch (cgErr: any) {
      // Fallback: read balances from Solana RPC / Jupiter, then price them with Coingecko.
      try {
        const holdings = await getHoldings(w);
        const meta = holdings.length ? await getTokensMulti(holdings.map((h) => h.mint)) : {};
        const r: Row[] = holdings.map((h) => {
          const m = meta[h.mint];
          return { mint: h.mint, amount: h.amount, name: m?.name ?? 'Unknown token', symbol: m?.symbol ?? '?', valueUsd: m?.price != null ? m.price * h.amount : null, reserve: m?.reserve ?? null };
        });
        r.sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0));
        setRows(r);
      } catch (e: any) {
        setErr(`Could not load the wallet. Check your connection and tap Retry. (${cgErr?.message ?? e.message})`);
      }
    } finally { setBusy(false); }
  }, []);

  const [viewing, setViewing] = useState<PublicKey | null>(null);
  const [lookup, setLookup] = useState('');
  useEffect(() => {
    if (!wallet) return;
    void Promise.resolve().then(() => { setViewing(wallet); return load(wallet); });
  }, [wallet, load]);
  const inspect = (v: string) => {
    const t = v.trim();
    if (!isSolanaAddress(t)) { setErr('That does not look like a Solana wallet address.'); return; }
    const pk = new PublicKey(t);
    setViewing(pk); setRows(null); setTotal(null); load(pk);
  };

  return (
    <ScrollView contentContainerStyle={s.pad}>
      <Text style={s.h1}>Check a wallet</Text>
      <Text style={s.sub}>Connect your wallet to find risky tokens you already hold. Read-only: nothing is signed.</Text>
      {!wallet && (
        <Pressable style={s.bigBtn} onPress={async () => { try { await onConnect(); } catch (e: any) { setErr(e.message); } }}>
          <Text style={s.bigBtnText}>Connect wallet</Text>
        </Pressable>
      )}
      <Text style={[s.dim, { marginTop: 4, marginBottom: 6 }]}>Or check any wallet by address (read-only):</Text>
      <View style={s.row}>
        <TextInput
          style={s.input} value={lookup} onChangeText={setLookup} placeholder="Paste wallet address" placeholderTextColor={C.dim}
          autoCapitalize="none" autoCorrect={false} onSubmitEditing={() => inspect(lookup)}
        />
        <Pressable style={s.smallBtn} onPress={async () => { const t = (await Clipboard.getString()).trim(); setLookup(t); inspect(t); }}>
          <Text style={s.smallBtnText}>Paste</Text>
        </Pressable>
        <Pressable style={s.smallBtn} onPress={() => inspect(lookup)}><Text style={s.smallBtnText}>Check</Text></Pressable>
      </View>
      {wallet && <Pressable onPress={() => onDisconnect().catch(() => {})}><Text style={[s.link, { marginTop: 8 }]}>Disconnect wallet</Text></Pressable>}
      {viewing && <Text style={[s.dim, { marginTop: 12 }]} selectable>{viewing.equals(wallet ?? PublicKey.default) ? 'Your wallet · ' : 'Viewing · '}{viewing.toBase58()}</Text>}
      {total !== null && <Text style={[s.h2, { marginTop: 12 }]}>Total value {usd(total)}</Text>}
      {rows && rows.length > 0 && <Text style={s.dim}>{rows.filter((r) => r.reserve !== null && r.reserve < 10_000).length} risky (thin liquidity) · {rows.filter((r) => r.reserve === null).length} unknown</Text>}
      {busy && <ActivityIndicator color={C.accent} style={{ marginTop: 16 }} />}
      {err && <Text style={s.err}>{err}</Text>}
      {err && viewing && !busy && <Pressable style={[s.btnOutline, { marginTop: 4 }]} onPress={() => load(viewing)}><Text style={s.btnOutlineText}>Retry</Text></Pressable>}
      {rows && rows.length === 0 && <Text style={s.sub}>No SPL tokens found in this wallet.</Text>}
      {rows?.map((r) => {
        const thin = r.reserve !== null && r.reserve < 10_000;
        const unknown = r.reserve === null;
        const lvl: Level = unknown ? 'unknown' : thin ? 'bad' : r.reserve! < 100_000 ? 'warn' : 'good';
        return (
          <Pressable key={r.mint} style={s.listItem} onPress={() => onOpen(r.mint)}>
            <Text style={[s.checkIcon, { backgroundColor: levelColor(lvl), marginRight: 10 }]}>{levelIcon(lvl)}</Text>
            <View style={{ flex: 1 }}>
              <Text style={s.listTitle} numberOfLines={1}>{r.name} <Text style={s.dim}>{r.symbol}</Text></Text>
              <Text style={s.dim}>{unknown ? 'No market data' : `Liquidity ${usd(r.reserve)}`} · tap for full check</Text>
            </View>
            <Text style={s.listRight}>{usd(r.valueUsd)}</Text>
          </Pressable>
        );
      })}
      <Attribution />
    </ScrollView>
  );
}

/* ---------------- Small parts ---------------- */
function Stat({ label, value }: { label: string; value: string }) {
  return <View style={s.stat}><Text style={s.statValue} numberOfLines={1} adjustsFontSizeToFit>{value}</Text><Text style={s.statLabel}>{label}</Text></View>;
}
function Attribution() {
  return (
    <Pressable onPress={() => Linking.openURL('https://www.coingecko.com/en/api')}>
      <Text style={s.attr}>Data by Coingecko API{hasProKey ? '' : ' (public tier)'}</Text>
    </Pressable>
  );
}
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  topbar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.line },
  logo: { color: C.text, fontSize: 22, fontWeight: '800' },
  walletPill: { borderWidth: 1, borderColor: C.purple, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6 },
  walletPillText: { color: C.text, fontSize: 13 },
  pad: { padding: 20, paddingBottom: 48 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  h1: { color: C.text, fontSize: 26, fontWeight: '800', marginBottom: 6 },
  h2: { color: C.text, fontSize: 18, fontWeight: '700', marginTop: 24, marginBottom: 4 },
  h3: { color: C.text, fontSize: 16, fontWeight: '700' },
  sub: { color: C.dim, fontSize: 15, lineHeight: 21, marginBottom: 16 },
  dim: { color: C.dim, fontSize: 13 },
  err: { color: C.bad, marginTop: 10, marginBottom: 10 },
  link: { color: C.accent, fontSize: 15 },
  row: { flexDirection: 'row', alignItems: 'center' },
  input: { flex: 1, backgroundColor: C.card, color: C.text, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: C.line },
  smallBtn: { marginLeft: 8, backgroundColor: C.card, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 11, borderWidth: 1, borderColor: C.line },
  smallBtnText: { color: C.text, fontWeight: '600' },
  btn: { backgroundColor: C.accent, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  btnText: { color: '#04120B', fontWeight: '800', fontSize: 15 },
  btnOutline: { borderWidth: 1, borderColor: C.purple, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  btnOutlineText: { color: C.text, fontWeight: '600' },
  bigBtn: { backgroundColor: C.purple, borderRadius: 16, paddingVertical: 22, alignItems: 'center', marginBottom: 16 },
  bigBtnIcon: { color: '#fff', fontSize: 30 },
  bigBtnText: { color: '#fff', fontWeight: '800', fontSize: 18 },
  listItem: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, borderRadius: 12, padding: 14, marginTop: 8 },
  listTitle: { color: C.text, fontSize: 15, fontWeight: '600', flexShrink: 1 },
  listRight: { color: C.text, marginLeft: 8, fontWeight: '600' },
  verdict: { flexDirection: 'row', alignItems: 'center', borderWidth: 2, borderRadius: 16, padding: 16, marginTop: 16, backgroundColor: C.card },
  score: { fontSize: 44, fontWeight: '900', marginRight: 16, minWidth: 64, textAlign: 'center' },
  verdictLevel: { fontWeight: '900', fontSize: 15, letterSpacing: 1 },
  verdictText: { color: C.text, fontSize: 15, marginTop: 2 },
  statsRow: { flexDirection: 'row', marginTop: 12, gap: 8 },
  stat: { flex: 1, backgroundColor: C.card, borderRadius: 12, padding: 12 },
  statValue: { color: C.text, fontWeight: '700', fontSize: 15 },
  statLabel: { color: C.dim, fontSize: 12, marginTop: 2 },
  check: { flexDirection: 'row', backgroundColor: C.card, borderRadius: 12, padding: 12, marginTop: 8 },
  checkIcon: { width: 24, height: 24, borderRadius: 12, textAlign: 'center', lineHeight: 24, color: '#fff', fontWeight: '900', marginRight: 12, overflow: 'hidden' },
  checkLabel: { color: C.text, fontWeight: '700', fontSize: 15 },
  checkDetail: { color: C.dim, fontSize: 13, marginTop: 2, lineHeight: 18 },
  card: { backgroundColor: C.card, borderRadius: 16, padding: 16, marginTop: 24, borderWidth: 1, borderColor: C.line },
  scanOverlay: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, justifyContent: 'center', alignItems: 'center' },
  scanFrame: { width: 240, height: 240, borderWidth: 3, borderColor: C.accent, borderRadius: 24 },
  scanHint: { color: '#fff', marginTop: 20, fontSize: 15, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  attr: { color: C.dim, fontSize: 12, textAlign: 'center', marginTop: 28 },
});
