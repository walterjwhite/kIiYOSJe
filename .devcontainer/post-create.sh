#!/usr/bin/env bash
# Runs once when a Codespace or Dev Container is created: the JavaScript
# dependencies, then the Android SDK packages android/app/build.gradle.kts pins.
# Safe to rerun by hand.
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

echo "==> node $(node --version), $(java -version 2>&1 | head -n 1)"

echo "==> npm ci"
npm ci

# The same platform and build-tools as the android job in
# .github/workflows/ci.yml, and compileSdk 37.2 / buildToolsVersion 37.0.0 in
# android/app/build.gradle.kts. sdkmanager skips what is already installed.
echo "==> Android SDK: platform-tools, platform 37.2, build-tools 37.0.0"
if [ -z "${ANDROID_HOME:-}" ]; then
    echo "ANDROID_HOME is not set; expected .devcontainer/Dockerfile to set it." >&2
    exit 1
fi
sdkmanager --licenses > /dev/null <<< "$(printf 'y\n%.0s' {1..50})"
sdkmanager --install \
    "platform-tools" \
    "platforms;android-37.2" \
    "build-tools;37.0.0"

echo "==> Ready. npm test · npm run demo:serve · (cd android && ./gradlew :app:testDebugUnitTest)"
