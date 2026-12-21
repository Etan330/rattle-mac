# syntax=docker/dockerfile:1
# RattleMac x86-64 Linux (AVX2) container definitions.
# Designed for Apple Silicon Macs via Rosetta 2 (OrbStack / Docker Desktop) or Linux CI.
#
# Targets:
#   - base:        Ubuntu 24.04 with gcc, git, rsync, curl, coreutils
#   - antt:        Builds the AnTT proof checker from official anthropics/rattle source (~15m, ~9 GiB RAM)
#   - rattle-full: Installs Bazelisk and runs full Rattle compiler bootstrap (4-6h on 12 cores, 32 GiB RAM per upstream README)

FROM --platform=linux/amd64 ubuntu:24.04 AS base

ENV DEBIAN_FRONTEND=noninteractive
ENV PATH="/root/.cargo/bin:/usr/local/bin:${PATH}"

RUN apt-get update && apt-get install -y --no-install-recommends \
    bash \
    ca-certificates \
    curl \
    gcc \
    g++ \
    git \
    libc6-dev \
    make \
    pkg-config \
    python3 \
    rsync \
    xz-utils \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace

# Quick architecture check helper invoked by RattleMac or users launching the container manually.
# Note: Rosetta 2 on Apple Silicon omits `avx2` from /proc/cpuinfo while still executing x86_64 binaries.
RUN printf '%s\n' \
  '#!/usr/bin/env bash' \
  'set -euo pipefail' \
  'echo "arch=$(uname -m)"' \
  'if grep -qw avx2 /proc/cpuinfo; then' \
  '  echo "avx2=ok"' \
  'else' \
  '  echo "avx2=not-reported (expected under Apple Silicon Rosetta 2; continuing on x86_64)" >&2' \
  'fi' \
  'exec "$@"' > /usr/local/bin/rattle-mac-entrypoint.sh \
  && chmod +x /usr/local/bin/rattle-mac-entrypoint.sh

ENTRYPOINT ["/usr/local/bin/rattle-mac-entrypoint.sh"]
CMD ["bash"]

FROM base AS antt

ARG RATTLE_REPO=https://github.com/anthropics/rattle.git
ARG RATTLE_REF=3237c1496bb7566637d2bacf51c67d8c984d4e56
ARG CARGO_BUILD_JOBS=2

RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain none \
  && git init /opt/rattle \
  && cd /opt/rattle \
  && git remote add origin "${RATTLE_REPO}" \
  && git sparse-checkout init --no-cone \
  && git sparse-checkout set /antt '!/antt/mathlib' \
  && git fetch --depth 1 --filter=blob:none origin "${RATTLE_REF}" \
  && git checkout --detach FETCH_HEAD \
  && cd /opt/rattle/antt \
  && CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS}" cargo build --release -p antt -p antt-core \
  && ln -s /opt/rattle/antt/target/release/antt /usr/local/bin/antt \
  && ln -s /opt/rattle/antt/target/release/antt-core /usr/local/bin/antt-core \
  && /usr/local/bin/antt --help >/dev/null \
  && rm -rf /opt/rattle/antt/target/release/deps /opt/rattle/antt/target/release/build /opt/rattle/antt/target/release/incremental /root/.cargo/registry

FROM antt AS rattle-full

ARG BAZELISK_VERSION=v1.25.0
RUN curl -fsSL "https://github.com/bazelbuild/bazelisk/releases/download/${BAZELISK_VERSION}/bazelisk-linux-amd64" \
      -o /usr/local/bin/bazel \
  && chmod +x /usr/local/bin/bazel

# Upstream note (anthropics/rattle/rattle/README.md):
# Bootstrapping the full self-hosted Rattle compiler takes 4-6 hours on 12 cores with 32 GiB RAM.
RUN cd /opt/rattle \
  && git sparse-checkout add /rattle /x86-model \
  && rustup target add x86_64-unknown-linux-musl \
  && cd /opt/rattle/rattle \
  && ./bootstrap.sh \
  && ln -s /opt/rattle/rattle/build/rattle /usr/local/bin/rattle
