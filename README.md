# Framebooks

Multi-tenant accounting, invoicing, POS, and financial management platform built with Next.js App Router, PostgreSQL, and Cloudflare R2.

## Stack

- **Framework**: Next.js 16 (App Router, Turbopack), React 19, TypeScript
- **Styling**: Tailwind CSS v4
- **Database**: PostgreSQL (Supabase / TLS pooler) via `postgres`
- **Auth**: NextAuth v4 (Google OAuth + Credentials), WebAuthn passkeys (`@simplewebauthn/server`), signed HTTP-only admin 2FA sessions
- **Storage**: Cloudflare R2 (`@aws-sdk/client-s3`)
- **Payments**: Payments.lk (primary), optional Stripe and PayHere adapters
- **Hosting / CI**: Vercel (`sin1`, cron jobs via `vercel.json`) and GitHub Actions (`.github/workflows/deploy.yml`)

## Prerequisites

- Node.js `>=20.0.0` (`npm` with `package-lock.json`)
- A TLS-enabled PostgreSQL database (`DATABASE_URL`)
- Cloudflare R2 bucket credentials (`R2_*`) and payment/OAuth credentials as needed

## Getting Started

1. **Install dependencies**:

   ```bash
   npm ci
   ```

2. **Configure environment variables**:

   ```bash
   cp .env.example .env.local
   ```

   Fill in all required `[SERVER ONLY]` keys (see `.env.example`), including `DATABASE_URL`, `NEXTAUTH_SECRET`, `NEXTAUTH_URL`, and `APP_MASTER_KEY`. Never commit `.env.local` or share secret keys.

3. **Run development server**:

   ```bash
   npm run dev
   ```

4. **Verify quality gates**:
   ```bash
   npx next typegen
   npm run typecheck
   npm run format:check
   npm test
   npm run build
   ```

## Available Scripts

- `npm run dev` - Start local development server with Turbopack
- `npm run build` - Build production application
- `npm start` - Start compiled production server
- `npm run lint` - Run ESLint
- `npm run format:check` - Run ESLint with `--max-warnings 0`
- `npm run typecheck` - Run `tsc --noEmit`
- `npm test` - Run unit and security test suites via Node test runner

## Security

Security posture, encryption key management, and vulnerability disclosure guidelines are documented in [SECURITY.md](./SECURITY.md).
