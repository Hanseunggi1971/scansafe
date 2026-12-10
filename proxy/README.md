# ScanSafe proxy

A tiny Vercel function that forwards the app's read-only Coingecko onchain requests and adds the API key on the server. The Android app contains no key.

- `GET /api/v3/onchain/...` → `https://pro-api.coingecko.com/api/v3/onchain/...` with `x-cg-pro-api-key`
- Only the endpoints the app uses are allowed (see `api/cg.js`); everything else returns 404.
- Set `COINGECKO_API_KEY` in the Vercel project's environment variables. Root directory: `proxy`.
