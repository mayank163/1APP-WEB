# Production security review — 4 November 2026

Scope: local backend, customer frontend, admin frontend, environment configuration, and npm advisory checks. This is a source review, not a penetration test or certification. No production endpoints or databases were accessed, and no application code was changed for this review. Findings below distinguish confirmed code paths from deployment-dependent risks.

## High priority

1. **Sub-admin management permits privilege escalation.** `backend/src/routes/adminRoutes.js:36-38` allows anyone with `sub_admins:write` to create/update admins. `backend/src/controllers/adminController.js:493-514` accepts any valid permissions, including for the caller's own account; it only excludes super-admin targets. A delegated admin can grant themselves access to users, bookings, verification, and other resources. Require super-admin authorization for permission delegation, or enforce explicit grant ceilings and prohibit self-modification. Apply the rule to creation as well as updates.

2. **Chat bypasses section permissions and exposes sensitive user fields.** `backend/src/controllers/chatController.js:19-25,157-186` treats any Admin as authorized, and the inbox queries full User documents with `.lean()`, returning them as `participant`. `backend/src/models/User.js:99-140,191` does not exclude bank account/routing numbers, verification-document references, or device tokens by default. Even an admin with no chat or user-data permissions can request the inbox. `backend/src/socket/chatHandlers.js:25-29` also allows all admins into any chat room. Require the intended section permission consistently in HTTP and sockets, and explicitly select only the participant ID, name, role, and avatar needed by the UI. Default-exclude sensitive fields from unrelated queries.

3. **Predictable fallback refresh-token signing key.** `backend/src/controllers/authController.js:871-874` and `backend/src/controllers/technicianAuthController.js:736-740` verify refresh tokens using a hardcoded fallback when `REFRESH_TOKEN_SECRET` is absent. `backend/src/config/runtime.js:3` does not require that secret. Under this misconfiguration, an attacker who knows a target ID and tokenVersion can construct a refresh token and obtain an access token. Require a strong, separate refresh secret at startup and remove both fallbacks. Local configuration sets a refresh secret, so this particular condition was not observed locally.

4. **Password changes do not revoke sessions.** `backend/src/controllers/authController.js:641-642,680-681` saves a new password without incrementing tokenVersion. The User save hook only hashes passwords (`backend/src/models/User.js:232`). Existing access and refresh tokens therefore survive a password reset or change. Admin password updates have the same problem; Admin has no tokenVersion field and admin tokens omit it (`backend/src/controllers/adminController.js:17-22,504`). Add session versions for both account models, increment them on password/security changes, and enforce them in refresh, HTTP, and socket handling. Disconnect existing sockets when sessions are revoked; handshake-only validation otherwise leaves established sockets active.

## Medium priority

5. **Admin update response can expose a password hash.** `backend/src/controllers/adminController.js:504-513` assigns a password, saves it, then returns the entire admin document. `select:false` only excludes passwords from database selection; it does not remove a newly assigned value from JSON serialization. An isolated Mongoose serialization check confirmed this behavior. Return an explicit safe admin DTO and add a serialization transform that removes password fields.

6. **Uploads can consume excessive process memory.** `backend/src/middleware/upload.js:3,17,34-40` uses memoryStorage with a default per-file limit of 50 MB. One service-media request permits 81 files, approximately 4 GB of buffered input; document/profile uploads also permit multiple large files. Concurrent requests increase the impact. Set a small aggregate request limit at the proxy, lower per-file/count limits per endpoint, limit upload concurrency, and stream larger media. Validate actual file contents rather than trusting client MIME headers. Some image paths re-encode with Sharp, but this is not a universal file-validation boundary.

## Dependency advisory results

`npm audit --omit=dev --json` completed against the registry for all four package roots:

| Package root | Low | Moderate | High | Critical | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| backend | 4 | 13 | 10 | 1 | 28 |
| frontend | 11 | 53 | 29 | 2 | 95 |
| admin | 13 | 53 | 32 | 2 | 100 |
| repository root | 0 | 0 | 2 | 0 | 2 |

These are advisory-affected package counts, including transitive packages; do not sum across roots as unique vulnerabilities. Backend examples include proxy-addr (critical), Sharp (high), and Axios (high). The proxy-addr advisory concerns trusted-proxy configuration; exploitability depends on deployment. Sharp processes uploaded images in this project, making its updates particularly relevant. Advisory references: https://github.com/advisories/GHSA-jqcg-44mw-7w3h and https://github.com/advisories/GHSA-wq5f-xc86-pv6w.

Frontend/admin counts include react-scripts build and development-server dependencies because they are declared under dependencies. They do not all represent vulnerabilities reachable in a compiled static website. Deploy compiled static output, keep development servers off public production interfaces, and assess browser-bundled libraries separately. Update dependencies in a branch and rerun builds and behavior checks; do not blindly apply force fixes or downgrade packages to satisfy the audit.

## Production configuration to verify

- The local backend environment currently has NODE_ENV=development, seven-day access tokens, no explicit CORS_ORIGINS, and no TRUST_PROXY setting. These observations do not establish the live configuration. Use NODE_ENV=production, strong random distinct secrets, explicit HTTPS origins, and a proxy trust setting matching the actual ingress topology. Actual secret values were not printed or copied into this report. A heuristic marked local secrets as placeholder-like; this needs review rather than assuming entropy from character count.
- Secrets in backend/.env, frontend/.env, and admin/.env are not tracked in the current Git index. Git history and cloud secret exposure were not comprehensively scanned.
- Check S3 public access and document delivery. Identity/tax/bank document keys share the upload helper used by other media. No private-document authorization or expiring download mechanism was established from this review; bucket policy was not inspected. Keep sensitive objects private and authorize every download.
- Browser tokens are stored in localStorage, including admin tokens. Script injection would expose them. Review raw HTML rendering in admin/src/pages/TechnicianJobs.jsx:1227, sanitize rich content at its rendering boundary, and consider HttpOnly secure cookies with the corresponding CSRF protections for browser sessions.
- Rate limits and OTP records use process-local storage. Multiple backend replicas will not share their state. Use a shared backing store before scaling authentication flows.
- Verify TLS termination, database network restrictions and least-privilege credentials, backups/restore, object encryption, deployment permissions, and frontend-host security headers in the actual infrastructure. Backend Helmet headers do not configure separately hosted frontends.

## Existing protections observed

Password hashing, authenticated booking routes and owner checks, active-admin resource permission middleware, explicit CORS origins in production startup validation, login rate limits, five-attempt OTP checks, production-disabled OTP simulation, safe generic production error responses, and server-side payment amount/provider verification are present. Their presence does not offset the findings above.

## Validation limits

Checks consisted of source tracing, npm audits, and isolated Mongoose serialization/schema checks. No exploit was run against production. Many security-related test files are currently deleted in the working tree, including auth, booking, OTP, payout, and socket-access tests; their coverage was unavailable and should be restored or replaced before release. Existing deletions and the previous notification-log change were preserved.

Recommendation: resolve high-priority authorization/session issues and assess/update backend dependencies before treating the project as production-ready.
