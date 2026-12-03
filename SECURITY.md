# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in Framebooks, please report it privately rather than opening a public issue:

- **Contact**: `security@frametoque.com`
- Please include reproduction steps, affected endpoints or components, and potential impact.

## Cryptographic & Data Protection Architecture

- **Transport Security**: Production deployments enforce HTTPS with HSTS, secure cookie flags (`HttpOnly`, `SameSite`, `Secure`), and TLS database connections (`DATABASE_SSL_STRICT` / `DATABASE_CA_CERT` support).
- **Application Encryption**:
  - Sensitive integration credentials and protected account/tax/billing fields use authenticated AES-256-GCM encryption bound with tenant/context Additional Authenticated Data (AAD) and key derivation from `APP_MASTER_KEY` / `INTEGRATION_ENCRYPTION_KEY`.
  - Passwords are hashed using `scrypt`.
  - HMAC-SHA256 signatures and timing-safe comparisons guard webhooks (Payments.lk, WooCommerce), customer display tokens, and signed cookies.
- **Key Management**:
  - `APP_MASTER_KEY`, `NEXTAUTH_SECRET`, `ADMIN_AUTH_SECRET`, `INTEGRATION_ENCRYPTION_KEY`, and `BLIND_INDEX_KEY` are strictly server-only environment variables.
  - Maintain secure, offline backups of encryption keys before deployment or rotation.
  - Database dumps (such as `backups/*.dump`) must never be committed to Git and should always be stored encrypted outside the repository.

## Operational Controls

- Demo seeders are gated behind `NODE_ENV !== "production"` and `ENABLE_DEMO_SEED === "true"`.
- SSRF protections reject loopback and private network targets for outbound image proxy and store URL validation.
- Upload handlers inspect file magic bytes and enforce strict size and MIME allowlists.
