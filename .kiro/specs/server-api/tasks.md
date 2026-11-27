# Tasks — local server API

- [x] 1. Bearer auth on all routes, bound to 127.0.0.1, body limit, single error mapper
- [x] 2. Constant-time token compare (issue: "Compare the API token in constant time") (done: packages/server/src/auth.ts uses secretEquals (timingSafeEqual) from packages/core/src/devices.ts; devices.test.ts covers equal, unequal and length-mismatch cases; timing itself is not tested)
- [x] 3. Host and Origin guards, no CORS (issue: "Reject requests with an unexpected Host or Origin header") (done: `host-guard.ts`, `host-guard.test.ts`; names beyond localhost and IP addresses via `MIND_ALLOWED_HOSTS`, browser origins via `MIND_ALLOWED_ORIGINS`)
- [x] 4. `MIND_TEST_TOKEN` honored only under test (done: `auth.ts` honors it only when `NODE_ENV=test` or `VITEST` is set, and the server warns at start when it is set otherwise; `auth-test-token.test.ts`)
- [ ] 5. Uniform `{ error, code, details? }` shape verified across routes (partial: `errors.ts` now returns `{ error, code, ref }` for unexpected errors and `{ error, code }` for provider failures, with no error or provider text (`errors.test.ts`); validation errors and most route-level errors still return `{ error }` only)
- [ ] 6. Pagination caps on list routes (partial: GET /events caps limit at 1000, packages/server/src/routes/events.ts; /metrics/signals and other lists are uncapped)
- [ ] 7. OpenAPI document and contract test (open: no OpenAPI document or contract test)
- [ ] 8. Version and API version in `/health`; client compatibility message (open: /health in routes/health.ts reports no version)
- [ ] 9. Request logging without query or body (open: no request logging middleware)
- [ ] 10. `mind token rotate` (open: no token rotate command in packages/cli)
