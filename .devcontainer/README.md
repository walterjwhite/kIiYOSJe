# Dev container / GitHub Codespaces

This folder builds the environment for `mind` in a browser tab: **Code →
Codespaces → Create codespace on main** (or *Dev Containers: Reopen in
Container* in a local VS Code), and everything below is installed and ready.

## What is in it

| Tool | Version | Comes from |
| --- | --- | --- |
| Node.js | 24 (`.nvmrc`) | `node` dev container feature (nvm) |
| JDK | 21, Temurin | `java` dev container feature (SDKMAN) |
| Android SDK | cmdline-tools, platform-tools, platform 37.2, build-tools 37.0.0 | `Dockerfile` + `post-create.sh` |
| Gradle | 9.9.3, via the committed wrapper | `android/gradlew` |
| `gh` | current | `github-cli` dev container feature |

The Android versions match `android/app/build.gradle.kts` and the `android` job in
`.github/workflows/ci.yml`. Bump them together. `postCreateCommand` runs
`.devcontainer/post-create.sh`, which does `npm ci` and then installs the SDK
packages with `sdkmanager`; it is safe to rerun by hand after a change.

## Working in the tab

```bash
npm test                     # vitest, about 20 seconds
npm run typecheck            # tsc --build
npm run demo:serve           # http://127.0.0.1:8787, from the committed snapshot
(cd android && ./gradlew :app:testDebugUnitTest :app:lintDebug)
```

Port 8787 is forwarded and labelled **mind server** in the Ports panel.

The VS Code extension runs in the container's extension host and reaches the
server at `127.0.0.1:8787`, so the Queue and the rest of the UI work with no
extra setup. Opening the forwarded `*.app.github.dev` URL **in a browser** is
refused: the server accepts only `localhost`/IP hosts and refuses any request
that carries a browser `Origin` (see "Host and Origin" in the root `README.md`),
so the extension, `curl` inside the container and the phone are the clients.
`curl` from a terminal in the container is the way to poke the API:

```bash
TOKEN=$(cat ~/.config/kIiYOSJe/mind/token)
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:8787/health
```

## What a browser-only environment cannot do

- **No emulator and no USB-attached phone.** `./gradlew :app:testDebugUnitTest`
  and `:app:lintDebug` are the Android checks that work here; installing the APK
  on a device is not. That is the same split CI has.
- **No local model.** Ollama is not installed and the 2-core Codespace is not a
  sensible place to run one, so `npm run demo:seed` is not useful here; the
  committed snapshot that `npm run demo:serve` restores needs no model. Real
  Directions and the live evaluation would need a hosted provider key
  (`MIND_AI_CONFIG`, see the root `README.md`).
- **No real accounts.** Gmail, Calendar, GitHub and Jira credentials stay out of
  the container; use the demo or add credentials per `LIVE.md` if you really
  mean to.

## Changing the environment

- SDK platform/build-tools: edit the `sdkmanager --install` list in
  `post-create.sh`, and keep it in step with `android/app/build.gradle.kts`.
- cmdline-tools: the `CMDLINE_TOOLS_VERSION` build arg in the `Dockerfile`. The
  current archive name is on <https://developer.android.com/studio> under
  "Command line tools only".
- Node and JDK: the feature versions in `devcontainer.json`. A `.nvmrc` bump is
  still what CI reads, so change both.
