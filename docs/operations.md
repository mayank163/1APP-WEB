# Deployment and verification

## Configuration and startup

The backend validates database URI, signing key, port, CORS origins, proxy hop count and API rate limit before accepting connections. It connects to MongoDB and initializes critical payment uniqueness constraints before listening. Startup fails with a nonzero exit code if initialization fails.

- Set `CORS_ORIGINS` to the exact customer and admin origins, separated by commas, without trailing slashes. Production requires this setting. HTTP CORS and Socket.IO use the same list. Native clients without an Origin header remain supported.
- Set `TRUST_PROXY` only to your known reverse proxy hop count, so IP rate limits identify the intended client.
- The global API limit defaults to 1000 requests per 15 minutes per IP. Set `API_RATE_LIMIT` appropriately for authenticated dashboard polling and shared networks. Authentication has additional IP/account limits.
- `GET /api/health` is liveness. `GET /api/ready` returns 503 when the database is disconnected or shutdown begins. Health checks bypass the global request limiter.
- SIGTERM/SIGINT stop periodic tasks, wait for in-flight work, close sockets and disconnect MongoDB. Shutdown has a 15-second deadline; uncertain provider outcomes remain subject to reconciliation.
- API errors omit unexpected internal details outside development. Request failure logs contain metadata, not request bodies or provider payloads.

## Database migrations

Startup no longer drops indexes or calls `syncIndexes()`. Back up the target database and pause registration writes before running:

```sh
npm run migrate:indexes --prefix backend
```

The migration removes the known stale service-name and technician-coordinate indexes and replaces changed email/phone index definitions. It preserves unrelated indexes and fails on unexpected errors. MongoDB does not permit sparse and partial on the same index; the email index now uses a partial filter for string emails on usable accounts. Test the migration on a restored staging database first. Do not run the older `migrate-technician-email-index.js` script after this migration: it predates usable-account uniqueness.

No database migration has been executed as part of the source changes.

## Background processing

The default `BACKGROUND_JOBS_ENABLED=true` preserves single-server behavior. For a separate process:

1. Set `BACKGROUND_JOBS_ENABLED=false` on every web instance.
2. Run `npm run worker --prefix backend` as one supervised worker process using the same backend environment.

The worker performs scheduled blog publication, offer reservation reconciliation, and bank payout reconciliation. Periodic tasks do not overlap within a process, retry on the next scheduled interval, log failures and wait for current work on shutdown. Payout records already use database leases and refuse to resubmit an uncertain payment. Blog publication uses a conditional update; payment verification and coupon settlement retain their existing database guards.

**Scaling limit:** OTP storage and rate limit counters remain in memory. Run one API process until a shared OTP/rate-limit store is implemented; restarts invalidate pending OTPs, and multiple API processes would have independent counters. A separate worker does not solve that API storage limitation.

## Staging checklist

Use a transaction-capable staging database and test payment providers. Verify:

- Customer registration, OTP cooldown, expiry, wrong codes, login, password reset and session expiry.
- Customer/admin/technician permissions, inactive accounts, and blocked socket room subscriptions.
- Booking with variants, add-ons and coupons; successful/declined payments; double-clicks and verification retries.
- Open booking cancellation updates its linked draft/open job. Assigned jobs cannot be cancelled; a concurrent assignment returns a conflict. Cancellation does not automatically issue a refund.
- Payment amount, currency and ownership checks; manually reconcile a paid attempt if the browser closes before verification.
- Technician invitation, acceptance, completion evidence, invoice and payout reservation/retry behavior.
- Scheduled publication and reconciliation after worker restarts.
- Customer/admin pages, deep links, unknown routes, loading states and reload recovery on mobile and desktop.

The automated tests use mocked persistence/providers; they do not prove real database concurrency or provider integration. Browser interaction checks, database migration rehearsal and real sandbox payment/refund tests are still required before production deployment. Existing unused-variable, accessibility and hook-dependency lint warnings remain outside the refactored modules. Route chunks and error boundaries improve loading and recovery but do not replace a full accessibility or visual audit.
