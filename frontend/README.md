# Customer website and technician dashboard

See the [project README](../README.md) for full installation and environment setup.

Run `npm start` in this directory (port 3000), or `npm run dev` from the root to start the API and admin portal too. Copy `.env.example` to `.env` only if you do not already have a configured file.

- Build: `npm run build`
- Tests: `npm test -- --watchAll=false --runInBand --watchman=false`

Pages load on demand. The technician dashboard requires a technician account. API authorization remains enforced on the backend.
