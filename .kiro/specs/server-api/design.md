# Design — local server API

## Middleware order

1. `hostGuard` (`host-guard.ts`): the request's host name must be `localhost`, `*.localhost`, an
   IP address, or listed in `MIND_ALLOWED_HOSTS`; 403 otherwise. If `Origin` is present it must be
   listed in `MIND_ALLOWED_ORIGINS` (empty by default); 403 otherwise. One middleware does both.
2. `bearerAuth`: `timingSafeEqual` on equal-length buffers (`secretEquals`); a token of a different
   length is rejected at once, so the length is not hidden. A device token is looked up by its
   SHA-256 hash and checked against its scopes. `POST /devices/pair` skips this step.
3. `bodyLimit` (Hono's limiter): refuses a body over 2 MiB with 400, counting the bytes as they
   arrive, so a chunked body or one that understates its `Content-Length` is stopped too.
4. `operatorPriority`: marks model calls made for the operator so they go before background ones.
5. Routes with `@hono/zod-validator`.
6. `errorResponse` as the single error mapper.

Guards run before auth so a rebinding page learns nothing from 401 vs 403 timing.

## Routes

`/health`, `/adapters`, `/goals`, `/digest`, `/brief`, `/thoughts` (with charters and questions
under `/thoughts/:id/`), `/directions`, `/actions`, `/signals`, `/metrics`, `/admin`,
`/proposals`, `/learnings`, `/events`, `/queue`, `/resolutions`, `/summary`, `/stream`,
`/devices`. `/signals` is the ingress
for adapters and tests; it uses the same pipeline as in-process adapters.

## Contract

Not built. Generate OpenAPI from the zod schemas used by the validators
(`@asteasolutions/zod-to-openapi` is a candidate; check its license and need
before adding any dependency, or hand-write a JSON document and test it against
the router). Commit the document and a contract test.

## Token handling

Generated once with `crypto.randomUUID()` pairs, written mode 600, and read once when the server
starts (replace with `crypto.randomBytes(32)` base64url when auth is next touched). To change it,
replace the file and restart. `mind token rotate` and re-reading on mtime change are not built.

## Testing

- No token, wrong token, wrong-length token: 401.
- Foreign Host, foreign Origin: 403 before auth.
- Oversized body, invalid body: 400 for both (there is no 413).
- No CORS headers on any response.
- Error responses contain no stack or paths.
