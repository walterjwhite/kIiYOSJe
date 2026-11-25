# Requirements — adapter packs (third-party and user-provided sources)

Status: draft for review. Nothing is built. It needs an issue with `human-approved-scope`:
it adds a way to run code that is not in this repository, touches how adapters are
registered, adds config files, and adds a Settings section.

## Introduction

Every source today (Gmail, Outlook, Google Messages, Calendar, GitHub, Jira) is a module
in this repository, registered in `registerDefaultAdapters`. Someone who needs another
source has to change the repo. This spec lets an operator install an **adapter pack**: a
folder that brings one extra source, without changing mind.

The risk is the point of the design. A pack is code the project has not reviewed, and a
source sees message content and may be able to send. So a pack runs as a **separate
process** that speaks a small JSON protocol over stdio, is **off until the operator
enables it**, starts in `observe`, and has no access to the database, to other adapters'
credentials, or to the send gates.

Nothing changes for an operator who installs no pack. Built-in adapters stay as they are,
and an adapter with no credentials stays idle: no polling, no model calls.

## Requirement 1 — What a pack is and where it lives

1. A pack SHALL be a folder installed under `<config dir>/adapters/<id>/`
   (`~/.config/kIiYOSJe/mind/adapters/<id>/` by default, or `MIND_CONFIG_DIR`), created
   with mode 700 on Linux and macOS. On Windows, where modes do not apply, it inherits the
   permissions of the user's profile and the docs say so. `<id>` is lower-case letters, digits, and hyphens, at most 40
   characters, and SHALL NOT collide with a built-in adapter id.
2. It SHALL contain `adapter.json`, the manifest (Requirement 2), and the program the
   manifest names. mind SHALL NOT run package-manager install steps, lifecycle scripts, or
   any build for a pack.
3. Installing SHALL copy the folder; it SHALL NOT enable it. Removing a pack SHALL delete
   the folder and its entry in `adapters.json`, and SHALL NOT touch the operator's
   credentials.
4. The repository's `package.json`, lockfile, and `allowScripts` SHALL NOT change when a
   pack is installed. Packs are not dependencies of mind.

## Requirement 2 — The manifest

`adapter.json` SHALL be validated with zod and SHALL contain:

| Field | Meaning |
| --- | --- |
| `id` | the adapter id; matches the folder name |
| `name`, `version`, `publisher` | shown to the operator |
| `protocol` | the protocol version it speaks (this spec defines `1`) |
| `runtime` | `node` or `executable` |
| `entry`, `args` | what to run, as an array, never a shell string. For `node`, `entry` is a `.js` or `.mjs` file in the folder, run with the server's own Node. For `executable`, `entry` is a program in the folder, or an object with one path per platform (`linux`, `darwin`, `win32`) |
| `credentials` | the one `credentials.yml` section it may read, and the keys it needs |
| `reads` | a plain sentence: what it reads and from where |
| `canSend` | whether it can send replies |
| `hosts` | the network hosts it says it will contact (documentation, not enforced) |
| `license` | an SPDX id |

1. A manifest that fails validation, names an `entry` outside its folder, or uses an
   unsupported `protocol` SHALL be refused with a message naming the field.
2. The operator SHALL see the manifest, in words, before installing and before enabling.

## Requirement 3 — Off until enabled, and observe first

1. The enabled packs are listed in `<config dir>/adapters.json`. The default is an empty
   list. A pack not listed SHALL NOT be started or read beyond its manifest.
2. A newly enabled pack SHALL start in `observe` with sends off, whatever its manifest
   says. It SHALL be able to send only when all hold: the manifest says `canSend`, the
   operator has turned on that pack's send switch (a separate switch per pack, default off,
   stored in `adapters.json`, so the global sending switches and their gates are unchanged), the matched Direction is at `autonomy: send`,
   `MIND_SEND_ENABLED=true`, the pause flag is off, and the draft is not empty. A human
   approval in the Queue remains the other way to authorize a send.
3. Enabling and disabling SHALL take effect without a restart of the whole server, and
   SHALL stop the pack's process when it is disabled.
4. A pack that is not enabled, or has no credentials, SHALL cost nothing: no process, no
   polling, no model call.

## Requirement 4 — It runs as its own process

1. The server SHALL start a pack with `spawn`, an argument array, the program resolved
   inside the pack folder (for `node`, the server's own Node binary, not a lookup on `PATH`),
   the folder as the working directory, and a **scrubbed environment**: only the variables
   the platform needs to run a program (on Windows `SystemRoot`, `TEMP`, and `TMP`), the
   home directory set to the pack folder, locale variables, and the pack's own credentials. It SHALL NOT receive the API token, the database path, other
   credentials, or the model provider's key.
2. The pack SHALL have no access to the database. It sees only the messages it sends
   over stdio and the requests the server sends it.
3. A program that needs a shell, which on Windows includes `.cmd` and `.bat` files, SHALL be
   refused. On Windows an `executable` SHALL be an `.exe`.
4. Stopping a pack SHALL stop its children too: on Linux and macOS by signalling its process
   group, on Windows by ending the process tree (`taskkill /T`, run without a shell).
5. The pack's standard error SHALL go to the server log as lines tagged with the pack id
   and SHALL be length-limited. Standard output is the protocol channel only.
6. Memory and time are bounded: a request with no reply within a set time (default 30
   seconds) SHALL fail; a pack that exits SHALL be restarted with exponential backoff and
   jitter and marked `failing` in `/health` after repeated failures; a pack sending more
   than a set rate of signals (default 100 per minute) SHALL be paused and the operator
   told once.
7. The operating system's process isolation is not a sandbox. The docs SHALL say a pack
   can still read the files its own user can read and contact any host, and that the
   operator is trusting its author. `hosts` in the manifest is documentation, not a firewall.

## Requirement 5 — The protocol (version 1)

Newline-delimited JSON, one message per line, UTF-8, each at most 1 MiB. Every message from
a pack SHALL be validated with zod; a malformed or oversized message SHALL be dropped and
counted, and a pack that sends too many is stopped.

1. Server to pack: `start` (with the pack's credentials section and its settings),
   `stop`, and, when the pack can send, `send` with an `OutboundDraft`.
2. Pack to server: `ready`, `signal` (a `NewSignal`: the same fields the built-in adapters
   produce, with `adapter` set by the server to the pack's id and any other value
   ignored), `state` (`ok`, `not_configured`, or `failing`, with a short reason that
   contains no message text), and `sent` or `error` in reply to a `send`.
3. The server SHALL set `adapter` and `account` on every signal itself. A pack cannot
   speak as another adapter.
4. Signals from a pack go through the normal pipeline: dedupe, normalize, injection
   scan, classify, match, decide, record. A pack cannot decide anything. Its text is
   untrusted data like any message.
5. A `send` SHALL be issued only by the pipeline after the gates in Requirement 3.2. A
   pack that claims a send succeeded without a `sent` reply SHALL be treated as failed.
6. The protocol version SHALL be in the manifest and in `start`. A server that does not
   support the pack's version SHALL refuse to start it and say why.

## Requirement 6 — Installing and managing from the editor

1. Settings SHALL have an **Adapters** section that lists built-in adapters and installed
   packs with their state (`not configured`, `observe`, `ok`, `failing`, `disabled`), the
   last success time, and, for a pack, its version and publisher.
2. The command **mind: Install Adapter from Folder…** SHALL ask for a folder, show the
   manifest in words (what it reads, whether it can send, which credentials section, its
   license) with a modal confirmation, and then copy it. It SHALL NOT download anything.
3. **Enable** and **Disable** are separate actions, each confirmed the first time. The
   send switch is a third, separate action with its own confirmation.
4. **Remove** deletes the folder and the list entry after a confirmation.
5. The extension SHALL NOT ask for, store, or show a pack's credentials. They are added to
   `credentials.yml` by the operator, as for built-in adapters.
6. A pack's state and errors in the UI SHALL show reasons and counts only, never message
   text.

## Requirement 7 — Honesty, licensing, and support

1. mind SHALL describe packs as unreviewed. It SHALL NOT claim a pack is verified, safe, or
   endorsed, and the docs SHALL say each pack's author is responsible for the provider's
   terms of use.
2. The licensing steering's five tests (documented, authorized, own credentials, least
   scope, revocable) apply to built-in adapters. For packs, the install confirmation SHALL
   show them as questions the operator should be able to answer about the pack.
3. mind SHALL ship no pack, and no example pack with a real integration. A documented
   example for authors SHALL use fixture data only, and the protocol documentation SHALL
   list every field.
4. The licensing of a pack is its author's. mind SHALL show the manifest's `license` and
   SHALL NOT copy, modify, or redistribute a pack.

## Requirement 8 — Privacy, audit, and logs

1. A pack sees the messages it reads and, when it can send, the drafts it is asked to
   send. It receives no other message content, no model output, and no operator notes.
2. Installing, enabling, disabling, the send switch, removing, a pack's state changes, its
   restarts, and its pause for rate each write one `events` row with the pack id, the
   version, and counts. Message text and credentials SHALL NOT appear in events or logs.
3. `privacy-data.md` SHALL list packs: where they are stored, that they are
   operator-installed code, and that content leaves the machine only if the pack sends it
   somewhere, which mind cannot see.
4. Purge SHALL remove pack folders and `adapters.json` along with the other local data.

## Requirement 9 — Tests

1. The manifest schema: valid and invalid cases, a `command` that escapes the folder, a
   colliding id, an unsupported protocol.
2. The process wrapper with a fake pack program: handshake, signals reach `ingest`,
   timeouts, restarts with backoff, a pack that floods, malformed and oversized lines.
3. Isolation: the pack's environment contains none of the server's secrets; `adapter` set
   by a pack is overwritten.
4. Safety: a pack cannot send unless every gate holds, even if it claims it can; a pack
   reply of `sent` with no request is ignored; the injection corpus runs on pack text.
5. Lifecycle: disabled packs start nothing; enable and disable without a restart; removal.
6. The extension: the Adapters section, install confirmation text, and that nothing is
   copied without confirmation.

## Requirement 10 — Platforms

1. Packs SHALL work on Linux, macOS, and Windows. Anything that depends on the platform (the
   scrubbed environment, the stop-the-tree command, path containment, line endings, file
   permissions) SHALL be a pure function that takes the platform as an argument, so each
   platform's behaviour is tested on any machine.
2. Path containment SHALL compare real paths with the platform's own rules (case-insensitive
   on Windows), SHALL reject symbolic links and Windows junctions anywhere in a pack, and
   SHALL treat a drive letter or a UNC path in a manifest as outside the folder.
3. The protocol's line reader SHALL accept `\n` and `\r\n`. Paths and arguments with spaces
   SHALL work, because nothing goes through a shell.
4. The per-platform behaviour that has only been tested with injected platform values SHALL
   be listed as unverified until a real run on that platform. CI on Windows is a task, and
   needs a change under `.github/`, which needs `human-approved-scope`.

## Not in this spec

Downloading or searching for packs (a marketplace); signing or verifying packs; running
packs in a container or with operating-system sandboxing; packs that write to the
database or add pipeline steps; packs that add Directions or model providers; in-process
plugins; installing from a git URL or an npm name (a later enhancement); runtimes other
than the server's Node and a native executable (a Python pack ships an executable launcher
or waits for a later runtime).
