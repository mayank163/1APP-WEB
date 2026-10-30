# VMARC service booking platform

A MERN application with customer booking, technician jobs, payments, support chat, and an admin portal.

| Directory | Purpose | Local address |
| --- | --- | --- |
| `backend` | Express API, Socket.IO, MongoDB, background tasks | http://localhost:5000 |
| `frontend` | Customer website and technician dashboard | http://localhost:3000 |
| `admin` | Admin portal | http://localhost:3001 |

## Local setup

Use Node.js 22 and npm. MongoDB must support transactions: use Atlas or a local replica set, including for cancellation, coupons and payouts.

1. Run `npm run install-all` from the repository root.
2. Copy each application's `.env.example` to `.env` if it does not already exist. Preserve existing configuration.
3. Configure `MONGODB_URI`, `JWT_SECRET` and `REFRESH_TOKEN_SECRET` with your own values. Configure the optional providers needed for your workflow.
4. Run `npm run dev` from the root to start all three applications.

Customer and admin API proxies both use port 5000. Explicit `REACT_APP_API_URL`, `REACT_APP_IMAGE_URL`, and `REACT_APP_SOCKET_URL` values override defaults; update all three if your API uses a different port. Browser environment variables are public build-time values. Keep secret provider keys on the backend.

Without an API override, both clients request `/api` on their current origin; configure your production reverse proxy accordingly. Customer routes require a history fallback to `index.html`; the admin portal uses hash routes. Configure the Socket.IO proxy as well.

For local OTP testing, `OTP_SIMULATION_ENABLED=true` logs development codes. Production always requires actual email/SMS delivery. Stripe and PayPal require provider configuration; use sandbox/test credentials for testing. Bank payouts default to manual mode.

## Validation

```sh
npm run check
npm test
npm run build
```

`check` validates backend JavaScript syntax. Tests cover auth permissions, route guards, OTP expiry/retry limits, payment verification/replay, cancellation, coupons, payout retry behavior, and socket room ownership using isolated mocks. They do not connect to your database or move funds. Production builds currently report existing lint warnings. GitHub Actions runs these checks on pushes and pull requests.

`npm run clean` removes dependency folders across all applications. Reinstall after using it. The old `seed` command was removed because its target file does not exist.

## Operations

See [deployment and validation notes](docs/operations.md) for migrations, environment settings, workers, known limitations, and a staging checklist.
