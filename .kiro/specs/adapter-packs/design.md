# Design — adapter packs

Status: draft for review.

## Why a separate process, not a plugin in the server

The server holds the database, every credential, and the send path. An in-process plugin
would run with all of that. A subprocess with a scrubbed environment and a narrow
protocol can read only what it is given, and everything it produces enters the pipeline
as untrusted data. This is the same stance as `security.md` rule 9 for `kiro-cli` and
`copilot` (argument arrays, a fixed binary path, a scrubbed environment), and the same
shape as the ACP client in `packages/pipeline/src/acp.ts`.

The trade-off: a process boundary is not a sandbox. The pack can still read the files its
user can and call any host. The design limits what the pack is *given*, not what the
operating system allows. The docs and the install dialog say so.

## Pieces

```
packages/core/src/adapter-packs.ts        manifest schema, adapters.json read/write, paths, id rules
packages/adapters/src/packs/protocol.ts   zod schemas for the messages (version 1)
packages/adapters/src/packs/process.ts    spawn, line framing, timeouts, restart with backoff, rate limit
packages/adapters/src/packs/adapter.ts    PackAdapter implements Adapter around one process
packages/adapters/src/packs/registry.ts   discover installed packs, enable and disable at run time
packages/server/src/routes/adapters.ts    GET /adapters, POST enable|disable|send-switch, DELETE
extension/src/adapters-section.ts         Settings section, install command, confirmations
```

`PackAdapter` is an ordinary `Adapter`, so the pipeline, the registry, and `/health` need
no special cases. It is registered only while the pack is enabled.

## Files

```
<config dir>/adapters.json                    { "enabled": ["acme-tickets"] }, mode 600
<config dir>/adapters/<id>/adapter.json       the manifest
<config dir>/adapters/<id>/...                the pack's program and files
<config dir>/credentials.yml                  the operator's own section for the pack
                                             the same file holds each pack's send switch (default off) and settings
```

## Install, enable, send: three separate steps

1. **Install** copies a folder the operator picked into `adapters/<id>/` after showing the
   manifest. Nothing runs. Fails if the id exists or collides with a built-in.
2. **Enable** adds the id to `adapters.json`, builds a `PackAdapter`, registers it, and
   starts it in observe mode.
3. **Send switch** lets the pack's `send` be called, behind the same gates as any send.

Each writes an event. Each has its own confirmation in the editor.

## The process wrapper

- `spawn(program, args, { cwd: packDir, env: scrubbed, stdio: ["pipe","pipe","pipe"], windowsHide: true })`
  with no shell. `program` is `process.execPath` for a `node` pack and the resolved `entry`
  for an `executable`. The entry is refused if its real path is outside the real `packDir`.
- Scrubbed environment: `PATH`, `LANG`, `LC_*`, `HOME=packDir`, `TZ`, and the keys the
  manifest names from the pack's credentials section, passed as `MIND_PACK_<KEY>`. The
  server's token, database path, model keys, and other sections are never included. A test
  prints the child's environment and compares it with an allowlist.
- Framing: one JSON object per line, at most 1 MiB. A line over the limit is dropped and
  the stream resynchronizes at the next newline. Parse and zod failures are counted per
  minute; past a limit the pack is stopped and marked `failing`.
- Requests to the pack (`start`, `send`) carry an id and wait for a reply with a timeout.
- Restart: exponential backoff with jitter, capped, reset after a stretch of health.
  `state: failing` after repeated failures; one log line per backoff window.
- Rate limit: a token bucket on `signal` lines. Over the limit the pack is paused, one
  event and one log line are written, and signals are dropped until it recovers.

## Protocol v1 (all messages are JSON lines)

```
server -> pack   {"type":"start","protocol":1,"credentials":{...},"settings":{...}}
server -> pack   {"type":"send","id":"r1","draft":{ ...OutboundDraft }}
server -> pack   {"type":"stop"}
pack -> server   {"type":"ready"}
pack -> server   {"type":"signal","signal":{ ...NewSignal without adapter and account }}
pack -> server   {"type":"state","state":"ok|not_configured|failing","reason":"..."}
pack -> server   {"type":"sent","id":"r1","externalId":"..."}
pack -> server   {"type":"error","id":"r1","reason":"..."}
```

`signal.signal` is parsed with the same zod schema used for adapter signals, minus
`adapter` and `account`, which the server fills in. `state.reason` is length-limited and is
shown to the operator, so it must not carry message text; the docs say so, and the UI shows
it as untrusted text.

## Gates for a send

`PackAdapter.capabilities.canSend` is `manifest.canSend && sendSwitch(id)`. If either is
false, `send` is not defined on the adapter, so `adapters.get(id)?.send` is undefined and
every existing send path already refuses. The rest of the gates (Direction autonomy,
`MIND_SEND_ENABLED`, the pause flag, a non-empty draft) are the existing ones and are not
re-implemented. A `sent` reply with no matching request id is ignored.

## Lifecycle without a restart

`registry.ts` keeps a map of running packs. Enable builds and registers one; disable calls
`stop`, waits briefly, then kills the process and unregisters it. The `AdapterRegistry`
gains `unregister(id)`. The ingest sink the server gives adapters at start is the same
function built-in adapters use.

## Routes (token required, bodies validated with zod)

```
GET    /adapters                     built-in and installed: id, name, state, version, publisher, enabled, canSend, sendSwitch
POST   /adapters/install             { path }  validates and copies; returns the manifest in plain fields
POST   /adapters/:id/enable
POST   /adapters/:id/disable
POST   /adapters/:id/send            { enabled: boolean }
DELETE /adapters/:id                 removes a pack; refuses a built-in
```

`install` takes a local path the extension picked. The server reads only that folder,
refuses symlinks that leave it, caps total size, and copies regular files and directories.

## Extension

The Settings **Adapters** section calls `GET /adapters`. The install command shows a modal
with the manifest in sentences, in the order: name, publisher, license, what it reads,
which credentials section it needs, whether it can send, the hosts it says it contacts, and
the reminder "mind has not reviewed this and cannot see where it sends data". Buttons: Install,
Cancel. After install, a notice says it is installed and off. Enable and the send switch
are further confirmations. The extension never touches a pack's credentials.

## Failure behavior

A pack that cannot start, answers wrongly, or floods never affects other adapters or the
server: it is marked `failing`, its process is stopped, and `/health` says so with a reason
and no message text. A pack that is `disabled` or has no credentials runs no process.

## Observability

`/health` per adapter gains `state` (`not configured`, `observe`, `ok`, `failing`,
`disabled`), `lastSuccessAt`, and for packs `version` and `publisher`, which is what
`observability.md` already promises. Metrics are unchanged.

## Tests

As listed in the requirements, plus: `PackAdapter` against a fake pack written as a small
Node script in the test folder (synthetic data only); a protocol fuzz with random bytes and
oversized lines; a test that the pack environment excludes secrets; a test that a pack
cannot claim `adapter: "gmail"`.

## Platforms

All platform differences live in `packages/adapters/src/packs/platform.ts` as pure functions
that take the platform as an argument. Nothing else in the pack code reads `process.platform`.

| Concern | Linux and macOS | Windows |
| --- | --- | --- |
| Pack folder | mode 700 | inherits the user profile's permissions; the docs say so |
| Environment kept | `PATH`, locale, `TZ`, `HOME` = pack folder | `SystemRoot`, `TEMP`, `TMP`, locale, `USERPROFILE` and `HOME` = pack folder. `SystemRoot` is needed for Node to start |
| Program | the entry file, or the server's Node | `.exe` only, or the server's Node. `.cmd` and `.bat` refused |
| Contained | `path.posix` real paths | `path.win32` real paths, case-insensitive, no drive letter or UNC in a manifest |
| Symlinks | rejected anywhere in a pack | symlinks and junctions rejected (both show up as symbolic links to `lstat`) |
| Stop | `kill(-pid)` on the process group (the pack is spawned detached) | `taskkill /pid <pid> /T /F`, run without a shell |
| Lines | `\n` | `\n` and `\r\n` accepted |

Because no Windows machine is available to the build, these are covered by tests that pass
the platform in. A real run on Windows is the last task, and until it happens the Windows
column is marked unverified in the docs and in `STATUS.md`.

The config directory is `%USERPROFILE%\.config\kIiYOSJe\mind` today (`homedir()/.config/...`).
That works, and moving it to `%APPDATA%` is not part of this spec.

## Decisions

1. **Example language:** Node. The protocol stays language-neutral.
2. **Folder install only for v1.** Installing from a git URL or npm name is a later
   enhancement, to be driven by what building the first pack teaches.
3. **Per-pack settings:** read from `adapters.json` by hand in v1; the Settings section
   shows them but does not edit them. (Assumed from the operator's answer; change it if
   the intent was to edit them in Settings.)
4. **Platform:** Linux, macOS, and Windows. Decided by the operator, because corporate
   systems run Windows.
