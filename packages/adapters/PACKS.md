# Adapter packs

An adapter pack adds one extra source to mind without changing mind. It is a folder with a
manifest and a program. mind runs it as a separate process after you enable it.

**mind has not reviewed any adapter pack and cannot see where one sends what it reads.** A
pack runs on your computer, as you. Install only code you trust. Before you rely on one,
check that its author documents the service it uses, that it uses your own credentials,
that it asks for the least access, and that you can revoke that access.

## Install, enable, send: three separate steps

1. **Install.** In VS Code run **mind: Install Adapter from Folder…** (or Settings, Adapters).
   You see what the pack says about itself, then confirm. The folder is copied to
   `<your mind folder>/adapters/<id>/`. Nothing runs, and the pack is off.
2. **Enable.** Settings, Adapters, Enable. The pack starts as its own program, with sending off.
   The list of enabled packs is `adapters.yml` in your mind folder. It is empty by default.
3. **Allow sending.** A separate switch, off by default, and only for a pack whose manifest says it
   can send. Even then a reply is sent only when you approve it in the Queue, or its Direction is
   set to `send`, sending is enabled in Settings, and sending is not paused.

Your mind folder is `~/.config/kIiYOSJe/mind` (on Windows `%USERPROFILE%\.config\kIiYOSJe\mind`), or
`MIND_CONFIG_DIR`. A pack that is not enabled, or has no credentials, runs nothing and costs nothing.

## What a pack is given

- Its own folder as its working directory and home.
- A scrubbed environment: only what a program needs to run, plus its own credentials as
  `MIND_PACK_<KEY>`. Not mind's token, database, other credentials, or model keys.
- No access to the database. A pack only sees what it reads itself and what mind sends it.

This is **not a sandbox**. A pack can still read files your user can read and contact any host. The
`hosts` list in the manifest is documentation, not a firewall.

## The manifest, `adapter.json`

| Field | |
| --- | --- |
| `id` | lower-case letters, digits, hyphens; matches the folder; not a built-in id |
| `name`, `version`, `publisher`, `license` | shown to you before you install |
| `protocol` | `1` |
| `runtime` | `node` (runs a `.js`, `.mjs` or `.cjs` file with mind's own Node) or `executable` |
| `entry` | a path inside the folder, with forward slashes. For `executable` it may be `{ "linux": "...", "darwin": "...", "win32": "bin/pack.exe" }` |
| `args` | extra arguments, an array. Never a shell string |
| `credentials` | `{ "section": "my-pack", "keys": ["apiKey"] }`: the one section of `credentials.yml` it may read |
| `reads` | a sentence on what it reads and from where |
| `canSend` | whether it can send replies |
| `hosts` | the hosts it says it contacts |

## The protocol

Newline-delimited JSON on standard input and output, one message per line, at most 1 MiB,
UTF-8. `\n` and `\r\n` both work. Standard error is for logs. Every line a pack writes is
validated; a bad or oversized line is dropped and counted, and a pack that sends too many is stopped.

mind to pack:

```json
{"type":"start","protocol":1,"credentials":{"apiKey":"..."},"settings":{}}
{"type":"send","id":"r1","draft":{"to":["a@example.test"],"body":"...","threadId":"t","replyToExternalId":null}}
{"type":"stop"}
```

Pack to mind:

```json
{"type":"ready"}
{"type":"signal","signal":{"externalId":"x1","threadId":"t","sender":"Pat","recipients":[],"kind":"ticket","subject":"...","body":"...","receivedAt":"2026-02-01T10:00:00Z","urgencyHint":null}}
{"type":"state","state":"ok","reason":"optional, no message text"}
{"type":"sent","id":"r1","externalId":"provider-id"}
{"type":"error","id":"r1","reason":"short, no message text"}
```

- `state` is `ok`, `not_configured`, or `failing`.
- A signal's `adapter` and `account` are set by mind. Any value a pack sends for them, or for any
  other unknown field, is ignored.
- Signals go through the normal pipeline: duplicate check, injection check, classify, match, decide.
  A pack decides nothing, and its text is untrusted like any message.
- Send only when asked. A `sent` for a request mind did not make is ignored.
- Limits (settings you can change in code only for now): `ready` within 10 seconds, a send answered
  within 30 seconds, at most 100 signals per minute, at most 20 invalid lines per minute.
- When a pack exits on its own, mind restarts it with backoff, and stops trying after five
  failures in a row. The state shows as failing in Settings and `/health`.

## An example

`packages/adapters/examples/hello-pack/` is a pack that emits one made-up ticket. Install it with
**mind: Install Adapter from Folder…** and choose that folder.

## Platforms

Linux, macOS, and Windows. On Windows a `node` pack works the same, and an `executable` must be an
`.exe`: `.cmd` and `.bat` files need a shell, which packs never use. Paths with spaces are fine.
Stopping a pack ends its children too.

**Windows is unverified.** The per-platform behaviour (environment, program resolution, stopping
a process tree, path rules) is tested on Linux with the platform passed in. It has not run on a
real Windows machine yet.
