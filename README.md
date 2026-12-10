# ScanSafe — scan a Solana token before you buy

**ScanSafe is a native Android app for Solana Seeker.** Point the camera at a token QR code (or paste an address) and get a plain-language safety verdict in seconds. Every number comes straight from the Coingecko API. Before you buy, ScanSafe checks the Jupiter quote against the Coingecko market price and blocks the trade if the token is high risk or the quote is too far from the market.

Built for the **Long Tail hackathon (Coingecko API × Superteam) — Seeker Mobile Apps track**, starting from the official Solana Mobile template **`expo-web3js-minimal`** (`npx solana-mobile@latest create`).

**Download the APK:** [latest release](https://github.com/Hanseunggi1971/scansafe/releases/latest)

| Home | High-risk verdict | Caution verdict | Wallet check |
|---|---|---|---|
| <img src="docs/home.jpg" width="180"> | <img src="docs/report-high-risk.jpg" width="180"> | <img src="docs/report-caution.jpg" width="180"> | <img src="docs/wallet.jpg" width="180"> |

*Screenshots are from a real Android phone running the release APK.*

## The problem

Most new Solana tokens are launched, pumped and dumped within days. The warning signs are all onchain: an active mint authority, a freeze authority, thin liquidity, a pool that is a few hours old, ten wallets holding most of the supply, or volume that is forty times the liquidity. But to see them you have to open a block explorer and know what you are looking at. People usually find out *after* they buy.

ScanSafe puts that check on your phone, one tap before the wallet signs.

## What it does

1. **Scan or paste.** Use the camera to read a token QR code (a plain address, a `solana:` URI or a link that contains a mint), or paste an address. A live **Trending on Solana** list lets you check what everyone is buying right now.
2. **Safety verdict (0–100).** ScanSafe scores up to 11 checks and explains each one in a sentence:

   | Check | Source | Red flag |
   |---|---|---|
   | Mint authority | Token Info | Creator can still print tokens |
   | Freeze authority | Token Info | Issuer can freeze your tokens |
   | Honeypot | Token Info | Flagged as a possible honeypot |
   | Liquidity | Token data | Under $10K in pools |
   | Pool age | Top pools | Oldest pool under 24 hours |
   | Holder concentration | Token Info / Top Holders | Top 10 wallets hold over 50% |
   | Developer holding | Token Info | Developer wallet holds over 10% |
   | Sell pressure | Top pools (24h txns) | Over 65% of trades are sells |
   | 24h crash or pump | Top pools | Down 30%+ or up 200%+ |
   | Bot-like trading | Token data | 24h volume over 20× liquidity |
   | GT Score | Token Info | Trust score under 30 |

   One fatal flaw (a honeypot or an active freeze authority) or two red flags make a token **HIGH RISK**, whatever the average says. A token is only called **LOWER RISK** if it has real liquidity and an established pool. Missing data is shown as *unknown* and is never guessed.
3. **Safe Buy.** Enter an amount of SOL. ScanSafe gets a Jupiter quote and compares the price you would pay with the Coingecko market price. If the gap is over 3%, or the token scored HIGH RISK, the buy button is locked. Otherwise the swap goes to your wallet through **Mobile Wallet Adapter** for you to approve.
4. **Signed scan receipt.** Sign a short message with your wallet ("I checked token X, score Y, at time Z"). This gives you a verifiable record of what you knew before you traded.
5. **Wallet check.** Connect your wallet, or paste any wallet address, and see every token in it ranked by value, with thin-liquidity holdings flagged. Tap any holding for the full verdict.

## How Coingecko API is used

Coingecko data drives every screen. ScanSafe uses the **onchain (GeckoTerminal) endpoints** with the hackathon Analyst key:

| Endpoint | Used for |
|---|---|
| `GET /onchain/networks/solana/trending_pools?include=base_token` | Home screen trending list |
| `GET /onchain/networks/solana/tokens/{address}/info` | Mint and freeze authority, honeypot flag, GT Score, holder distribution, developer holding |
| `GET /onchain/networks/solana/tokens/{address}?include=top_pools` | Price, liquidity, 24h volume, pool age, 24h buys and sells, 24h price change |
| `GET /onchain/networks/solana/tokens/{address}/top_holders` | Top-holder concentration (Analyst plan) |
| `GET /onchain/wallets/{address}/balances?networks=solana` | Wallet check: every holding with USD value and liquidity in one call (Analyst plan) |
| `GET /onchain/networks/solana/tokens/multi/{addresses}` | Fallback pricing for wallet holdings |

The SOL price used by Safe Buy also comes from Coingecko. All data is attributed in the app with "Powered by Coingecko API", linked to coingecko.com/en/api, following the Coingecko attribution guide.

**No API key in the APK.** The app calls Coingecko through a tiny proxy in [`/proxy`](proxy), a Vercel function. The proxy adds the key on the server and forwards only the read-only endpoints above.

## How Solana Mobile is used

- **Mobile Wallet Adapter** through the template's `MobileWalletProvider` / `useMobileWallet` (`@wallet-ui/react-native-web3js`), on `solana:mainnet`. It works with Phantom, Solflare, Seed Vault or the Fake Wallet.
  - `connect` (MWA authorize) for Connect wallet and the wallet check.
  - `signAndSendTransactions` sends the Safe Buy swap, a versioned transaction built by Jupiter.
  - `signMessages` signs the scan receipt.
- **Solana mainnet data.** Token decimals and parsed token accounts are read over RPC. There is a fallback list of public RPCs, then Jupiter holdings, so the wallet check still works when one host is unreachable.
- **Jupiter** (`lite-api.jup.ag/swap/v1`) provides swap routing and quotes.

## Install (judges)

1. On an Android phone (Seeker, Pixel, Galaxy…), open the **[latest release](https://github.com/Hanseunggi1971/scansafe/releases/latest)** and download the `.apk`.
2. Open it, allow installs from this source when asked, and install.
3. Have a Solana wallet app installed (Phantom or Solflare) to try Connect, Safe Buy and the signed receipt.

**About the wallet warning.** Phantom may show *"This app's identity could not be verified"* when you connect. This is normal for an app that is side-loaded and not yet published on the Solana dApp Store: the identity check works through the dApp Store / Digital Asset Links. You can safely connect. Nothing is signed without your approval.

**If the wallet check cannot reach Solana:** some phones use a "Private DNS" ad-blocker that blocks Solana RPC domains. The wallet check uses the Coingecko wallet endpoint first, so it normally works anyway.

## Build it yourself

```bash
git clone https://github.com/Hanseunggi1971/scansafe && cd scansafe
npm ci
cp .env.example .env        # EXPO_PUBLIC_API_BASE = your proxy URL (no key in the app)
npx expo prebuild --platform android
cd android && ./gradlew assembleRelease
```

Proxy: deploy the `proxy/` folder to Vercel (root directory `proxy`) and set `COINGECKO_API_KEY` as an environment variable there.

Every push to `main` builds a release APK in GitHub Actions (`.github/workflows/android-apk.yml`) and publishes it as a GitHub release. The APK contains no API key.

**Stack:** Solana Mobile `expo-web3js-minimal` template · Expo SDK 58 · React Native 0.88 · TypeScript · expo-router · expo-camera (QR) · Mobile Wallet Adapter (`@wallet-ui/react-native-web3js`) · @solana/web3.js · Jupiter swap API · Coingecko API (onchain) through a Vercel proxy.

```
app/                       expo-router entry (from the template)
components/app-providers   MobileWalletProvider + network (from the template)
components/scansafe-app    screens: Home, Scanner, Report (+ Safe Buy), Wallet
src/coingecko.ts           Coingecko API client (via proxy)
src/risk.ts                the 11 checks and the verdict rules (pure functions)
src/wallet.ts              Jupiter quote/swap builder, RPC fallbacks, QR parsing
proxy/api/cg.js            Vercel function that holds the API key
```

## Built during the hackathon

This whole project was built from 9 December 2026 onwards, during the Long Tail hackathon.

## Disclaimer

ScanSafe gives risk signals, not financial advice. A good score does not mean a token is safe, and you can still lose money. Only risk what you can afford to lose.

---
Powered by [Coingecko API](https://www.coingecko.com/en/api/).
