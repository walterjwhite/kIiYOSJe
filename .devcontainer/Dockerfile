# The Android SDK command-line tools, which no official Dev Container feature
# provides. Node 24, JDK 21 and the GitHub CLI come from the features in
# devcontainer.json. The SDK packages themselves are installed by
# post-create.sh, not here, because sdkmanager needs a JDK and features are
# installed after this image is built.
FROM mcr.microsoft.com/devcontainers/base:ubuntu-24.04

# Pinned to the version Google publishes on developer.android.com/studio under
# "Command line tools only". Bump it when the archive disappears.
ARG CMDLINE_TOOLS_VERSION=15859902

ENV ANDROID_HOME=/usr/local/lib/android \
    ANDROID_SDK_ROOT=/usr/local/lib/android \
    PATH=${ANDROID_HOME}/cmdline-tools/latest/bin:${ANDROID_HOME}/platform-tools:${PATH}

USER root

RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends unzip; \
    rm -rf /var/lib/apt/lists/*; \
    curl -fsSL -o /tmp/cmdline-tools.zip \
      "https://dl.google.com/android/repository/commandlinetools-linux-${CMDLINE_TOOLS_VERSION}_latest.zip"; \
    mkdir -p "${ANDROID_HOME}/cmdline-tools"; \
    unzip -q /tmp/cmdline-tools.zip -d /tmp/cmdline-tools; \
    mv /tmp/cmdline-tools/cmdline-tools "${ANDROID_HOME}/cmdline-tools/latest"; \
    rm -rf /tmp/cmdline-tools /tmp/cmdline-tools.zip; \
    if id vscode >/dev/null 2>&1; then \
      chown -R vscode:vscode "${ANDROID_HOME}"; \
    fi

USER vscode
