# Design — adapters and onboarding

## Layout

`packages/adapters/src/<source>/` holds `client.ts` (network), `adapter.ts`
(contract), and pure mapping modules with unit tests. The registry
(`pipeline/src/adapter-registry.ts`) owns lifecycle, and `poller.ts` holds the polling loop,
backoff and the status `/health` shows.

## State machine per adapter

`not configured` → `observe` → `ok`, with `failing` reachable from `observe` and
`ok`. Transitions are logged once. `failing` retries with exponential backoff and
jitter and returns to the previous state on success.

## Credentials

Environment first, then `credentials.yml` (mode 600). The adapter asks core for
its keys by name and treats absence as `not configured`. OAuth refresh happens in
`client.ts`; refreshed access tokens stay in memory; the refresh token never
leaves the credentials file.

## Scopes (document and keep minimal)

| Adapter         | Read                                     | Send                                                      | Notes                                           |
| --------------- | ---------------------------------------- | --------------------------------------------------------- | ----------------------------------------------- |
| Gmail           | `gmail.modify` (one scope for all)       | same scope                                                | built: wider than the minimum; narrowing is open |
| Outlook (Graph) | `Mail.ReadWrite`                         | `Mail.Send`                                               | built: requested together, with `offline_access` |
| Calendar        | `calendar` (same Google token)           | same scope                                                | ICS URL option needs no OAuth                   |
| Google Messages | Matrix access token on operator's bridge | via bridge                                                | operator installs and runs the bridge           |

Confirm against current provider docs when implementing; scopes change.

## Testing

- Contract test run against every adapter with a fake HTTP layer.
- Mapping tests with recorded, anonymized provider payloads.
- Failure tests: 401, 429 with `Retry-After`, 5xx, network down, revoked token.
- Replay test for dedupe.

## Not supported

Teams. The unofficial web-client adapter was removed because it violated the
authorized-API rule. Do not reintroduce it.
