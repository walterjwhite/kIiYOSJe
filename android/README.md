# mind — Android client

> **Work in progress.** This client has not yet been exercised on a device.
> Treat pairing, send approvals, and offline caching as unverified until a
> real-device pass is done.

A paired phone client for the local `mind` server, covering the same areas as
the VS Code extension: the Queue, the Map, all five Digest sections, Signals,
Directions, Learnings, Analytics, Activity, the Journal, the Developer views and
Settings. Pairing is the only setup, and every area is one tap from the list the
app opens on.

The phone is a reader and a triage surface, not a second editor. It uses the
same endpoints and shows the same numbers and wording; anything the token was
not granted is hidden with one line saying so, and what stays editor-only
(Accept/Reject on a proposal, moving mail to Trash, pausing sends, revoking a
device) is shown read-only or not at all.

This is deliberately not a second inbox. It shares the server's Queue, Journal,
settings and Directions; the server remains the single source of truth. The last
successfully loaded queue is kept on the device and labelled as cached when the
server cannot be reached.

## Pairing (under a minute)

1. Start the server on a machine the phone can reach:

   ```bash
   MIND_BIND_HOST=0.0.0.0 npm run dev
   # Reach it by IP address. To use a name such as mind.lan instead, also set MIND_ALLOWED_HOSTS=mind.lan.
   # the server logs a warning when it is bound beyond loopback
   ```

   Find the machine's private address (`ipconfig getifaddr en0`,
   `hostname -I`, or the router's device list). Keep the port to a trusted
   private network.

2. In VS Code: **mind → Devices**. Press **+ Add new Device**, pick a name and permissions
   (a phone defaults to `read` + `capture`); the pairing code appears at once.

3. In the app: **Scan pairing QR code**, and point the phone at the code beside
   the six digits. The QR code carries the address _and_ the code, so both
   fields are filled in; pairing is still one explicit tap, so a code scanned by
   mistake is not spent. Both fields stay editable and can be typed by hand.

   The app exchanges the code for its own token, stored encrypted with a key in
   the Android Keystore.

The address in the QR code is `mind.pairingServerUrl` if set, and otherwise
this machine's private IPv4 address (the extension itself keeps talking to
`mind.serverUrl`, usually loopback). When the phone reaches the server over USB
instead — `./deploy-debug.sh --local` forwards the port with `adb reverse` — set
`mind.pairingServerUrl` to `http://127.0.0.1:8787` so the scanned address is the
forwarded one.

The code is single-use, expires in ten minutes, and accepts five wrong tries.
Revoke the phone from the same Devices screen; it is locked out on its next
request while every other client keeps working. Unpairing in the app only
forgets the token locally — revoke on the server too.

## Screens

The app opens on a list of every area the VS Code sidebar has, in the same
order, with the Digest sections and the Developer pair grouped as they are
there. Tapping a row opens it; back returns to the list, and the open area
survives rotation and process death. Every area is built, and every screen
follows the same rules: a control the token cannot use is hidden with a line
saying which permission is missing, and a refused request is shown in the
server's own words.

| Area                                 | What the phone does                                                                                                                                                                                                                                                                                     | Permission it uses                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Queue                                | Focus / Later / Needs a look / Prune groups and counts, live updates from `/stream/events` while in front (30 s fallback), approvals, acknowledge, capture a thought, create and open goals                                                                                                             | `read`; `capture` for goals, thoughts and review writes; `send` for approve and discard |
| Map                                  | Unlinked signals, assign one to a goal, pending mail moves                                                                                                                                                                                                                                              | `read`; `settings` to assign                                                            |
| Digest — Overview                    | Range filter (the same windows as Signals), counts per section, today's summary, dismiss all time-sensitive, restore all / dismiss all removed                                                                                                                                                              | `read`; `render` for the summary; `capture` to dismiss; `settings` to restore           |
| Digest — Time-sensitive, New signals | Range filter, rows open the signal; acknowledge, mark read, unfile, dismiss                                                                                                                                                                                                                                  | `read`; `capture` for the writes                                                        |
| Digest — Filed and Removed           | Range filter, why a row was filed (matched interest, muted topic), restore or clear a removal                                                                                                                                                                                                                | `read`; `settings` to restore                                                           |
| Signals                              | Range filter, the same fields as the editor (channel, sender, subject, summary, disposition, Direction, received), display flags honoured; detail reclassifies, links/unlinks a goal, acknowledges, undoes, marks reviewed                                                                              | `read`; `capture` for acknowledge/undo/reviewed; `settings` for reclassify and link     |
| Directions                           | Every authored Direction, enabled state, the file it came from, sample and override counts; enable, edit the YAML, preview, create                                                                                                                                                                      | `read`; `settings` for the writes                                                       |
| Learnings                            | Notes and suggestions, reclassification history, proposal insights                                                                                                                                                                                                                                      | `read`; Accept and Reject stay in the editor                                            |
| Activity, Journal                    | Weekly files and their notes; add a journal note                                                                                                                                                                                                                                                        | `read`; `capture` to add a note                                                         |
| Analytics                            | The same `/metrics` numbers and the weekly coverage curve, with the editor's explanation                                                                                                                                                                                                                | `read`                                                                                  |
| System Events, Model Trace           | System Events: the raw event log. Model Trace: the editor's screen — the same range segments, stat cards, the step → model → outcome graph (goal-linked outcomes named by title), a "Running now" list with elapsed seconds, then the model calls and processed signals, with no prompt or message text | `read`                                                                                  |
| Settings                             | Server status, sending state (read-only), AI provider, quiet period and days (editable), signal display flags (editable), focus and triage limits                                                                                                                                                       | `read`; `settings` to edit                                                              |
| Devices                              | This phone's name and permissions, unpair; listing, re-scoping and revoking stay in the editor                                                                                                                                                                                                          | none beyond the session                                                                 |

A control the token cannot use is hidden, with one line saying which permission
is missing and where to grant it, rather than left in place to fail on tap. A
403 is shown in the server's own words ("device 'Pixel' does not have the
'send' permission"). A 401 means the phone was revoked or its token is no
longer known: the app clears the session, its cached queue and its Keystore key,
and returns to pairing with that explanation, never with the token.

With no reachable server the Queue is shown from the cache with its age, and
every write is refused with "The server cannot be reached" rather than queued.
The app opens its event stream only while it is in the foreground; the same
screen also refreshes on return and on pull, so nothing polls in the background.

Nothing logs the token, a message body, a draft, or a sender. The only thing kept
on disk beyond the session is the last queue payload, for the offline view.

## Building

Open `android/` in Android Studio (Ladybug or newer), or with JDK 17+. The
committed Gradle wrapper downloads the pinned Gradle 9.9.2, so nothing else
needs installing.

The quickest path is the deploy script. It finds a JDK 17 or newer — `JAVA_HOME`
first, then `java` on `PATH`, `~/.jdks`, `/usr/lib/jvm`, a NixOS store JDK or
Android Studio's bundled JBR, picking the newest by version — then the Android
SDK and the device (or takes `JAVA_HOME` / `ANDROID_HOME` / `--serial`), builds,
installs over the existing app (keeping the paired token) and launches it:

```bash
./deploy-debug.sh                 # build, install, launch on the connected phone
./deploy-debug.sh --build-only    # just the APK, no phone needed
./deploy-debug.sh --local         # ...and 'adb reverse tcp:8787 tcp:8787' over USB
```

`--local` forwards the server port to the phone, so the phone can pair to
`http://127.0.0.1:8787` without the server binding to the network. `MIND_PORT`
changes the port (default 8787).

By hand the same two steps are:

```bash
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

The APK lands in `app/build/outputs/apk/debug/`. Minimum SDK 26, target SDK 37.
The Gradle and Compose versions are pinned in `build.gradle.kts`; update them
together when the toolchain moves.

Unit tests cover what the phone does with every payload it reads — queue, goals,
digest, signals, directions, learnings, metrics and coverage, activity, events,
trace, settings, resolutions, summary and preview — plus the pairing response and
the client's HTTP and streaming behaviour. They run on the JVM, so they need no
device:

```bash
./gradlew :app:testDebugUnitTest
```

Android lint runs the same way and is configured with `warningsAsErrors = true`
in `app/build.gradle.kts`, so a warning fails the build exactly like an error:

```bash
./gradlew :app:lintDebug          # report: app/build/reports/lint-results-debug.html
```

Four checks are deliberately off, each with its reason in the same `lint` block:
`GradleDependency` (lint flags every new release immediately, and upgrades are a
separate change), `OldTargetApi` (it starts failing the day a newer Android release
ships; raising `targetSdk` changes runtime behavior and is its own change), `InsecureBaseConfiguration` (cleartext on a private network is
the documented tradeoff below) and `MonochromeLauncherIcon` (the themed icon
lives in `mipmap-anydpi-v33`, but the check only reads the base icon file).
Everything else must be clean.

CI runs lint, those tests and the debug build on every pull request and main
push: the `android` job in `.github/workflows/ci.yml` uses JDK 21, Gradle 9.9.2
and Android platform 37.2, and uploads the APK as the
`android-debug-apk` artifact. It is a lint, compile and unit-test check, not a
run on a device or emulator.

## Network security

The server normally speaks plain HTTP on a private address. Android's network
security config matches named hosts rather than private CIDR ranges, so the app
permits cleartext (`res/xml/network_security_config.xml`) and relies on the
operator entering a private address. A token sent over cleartext on a shared
network can be observed; for use away from home, put the server behind a VPN
(WireGuard/Tailscale) or an HTTPS reverse proxy rather than exposing port 8787,
and never enter a public HTTP address.

The device token is the whole authorization: it is sent as a bearer token on
every call and the server enforces the granted scopes on each route. It is not
logged, and the app's backup is disabled so it does not ride along to cloud
backup.

## What is not here

- Editor-only actions: Accept/Reject on a proposal, moving mail to Trash,
  pausing or resuming sends, and revoking a device. They stay in VS Code; the
  phone shows their state read-only or leaves them out.
- Audio brief playback, dictation and offline write queues (PLAN.md Appendix A §2).
- Revoking another device from the phone: device management is master-token
  only, so a lost phone cannot revoke the editor.
- Push notifications: `mind` does not push, by design.
