# Framebooks Performance & Vercel Resource Budgets

This document defines the performance and resource budgets established to keep Framebooks comfortably within Vercel Hobby limits (Fluid Active CPU and Functions Storage) while keeping client loads fast.

## Budgets

| Metric | Budget | Notes |
| --- | --- | --- |
| Largest single `.nft.json` function trace | `<= 5.5 MB` | Inspect with `npm run perf:check` after `next build` |
| Total sum across all `.nft.json` traces | `<= 290 MB` | Measures duplicated/shared dependencies across functions |
| Forbidden client/server bloat packages | `0` occurrences | Must not reintroduce `@aws-sdk/*` or client `crypto-browserify` |
| Static public/marketing routes (`/`, `/login`, `/guide`, `/privacy`, `/terms`, `/cookies`, `/refund`, `/help`) | Static / SSG | Never read request `cookies()` or `headers()` uncached |
| Public `/api/plans` | ISR (`revalidate = 3600`) | Must stay cacheable without `force-dynamic` |
| Layout/auth DB queries | Deduplicated (`React.cache`) | Never run duplicate user/tenant/maintenance queries or runtime DDL per request |
| Production build client chunk size (`Largest single .js` under `.next/static`) | `<= 650 KB` raw | Heavy libs (`recharts`, `jspdf`, `html2canvas`, `@zxing/library`, `qrcode.react`) stay lazy-loaded |

## Measuring Locally

1. **Production build & budget check** (never connects to production DB):
   ```bash
   DATABASE_URL="postgresql://build:build@127.0.0.1:5432/build" npm run build
   npm run perf:check
   ```
2. **Next.js Bundle Analyzer**:
   ```bash
   npx next analyze --output
   ```
   Opens/writes route-by-route client + server sizes to `.next/diagnostics/analyze`.

3. **Development Server Timing**:
   In `next dev` (`NODE_ENV=development`), `withDevTiming` and `createDevTimer` (`src/lib/perf.ts`) emit `[perf] <op>: <ms>` logs and `Server-Timing` on `/api/user/bootstrap` with zero PII or tenant metadata.

## Dependency & Architecture Rules

- **No `@aws-sdk/*`**: `src/lib/r2.ts` uses zero-dependency Node `crypto` + `fetch` AWS SigV4 (`AWS4-HMAC-SHA256`) for Cloudflare R2.
- **No Node built-in `crypto` in client components**: `src/lib/gravatar.ts` uses pure-JS `md5Hex()` so Turbopack/Webpack does not bundle `crypto-browserify` or `stream-browserify`.
- **Keep charts, PDF export, and camera barcode scanners lazy-loaded** via `next/dynamic(..., { ssr: false })` or dynamic `import(...)` in event handlers.
- **Keep `vercel.json` pinned to `"regions": ["sin1"]`** matching the database region.
- **Vercel Dashboard Retention**: Keep a tight Deployment Retention policy under Project Settings -> Deployment Retention to keep Functions Storage well below 10 GB.
