# syntax=docker/dockerfile:1
# Build from the repository root. See benchmarks/README.md.

FROM debian:trixie-slim AS blood-toolchain
ARG TARGETARCH
ARG BLOOD_VERSION=0.0.28
# `blood build` links with Clang 16 or later.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates clang curl git libc6-dev lld \
 && rm -rf /var/lib/apt/lists/*
RUN set -eu; \
    case "$TARGETARCH" in \
      amd64) arch=x86_64; sum=6722f48ec0407017595c0539682077132385607710f1657e3766884a6483365b ;; \
      arm64) arch=arm64; sum=657610f36a2c0b04148a651f2f1308f58ef304e11f2991a4b7e0ad2207db1bce ;; \
      *) echo "Blood has no Linux build for $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /tmp/blood.tar.gz "https://github.com/anomalyco/blood/releases/download/v${BLOOD_VERSION}/blood-${BLOOD_VERSION}-linux-${arch}.tar.gz"; \
    echo "$sum  /tmp/blood.tar.gz" | sha256sum -c -; \
    mkdir /opt/blood; \
    tar -xzf /tmp/blood.tar.gz -C /opt/blood; \
    rm /tmp/blood.tar.gz
ENV PATH="/opt/blood:$PATH"

# Only the lock and manifest, so that source changes do not fetch packages again.
FROM blood-toolchain AS blood-packages
WORKDIR /packages
COPY package.blood package.lock ./
RUN grep -q "refs/tags/v${BLOOD_VERSION}\"" package.lock \
 || { echo "package.lock does not use Blood ${BLOOD_VERSION}; update BLOOD_VERSION and its checksums" >&2; exit 1; }
RUN blood pkg fetch

FROM blood-packages AS blood-build
WORKDIR /src
COPY . .
RUN blood --frozen build blood_server.main --release -o /blood_server

FROM debian:trixie-slim AS blood
LABEL blood-fastify.bench=true
COPY --from=blood-build /blood_server /blood_server
USER nobody
CMD ["/blood_server"]

FROM node:26.12.1-trixie-slim AS fastify
LABEL blood-fastify.bench=true
ENV NODE_ENV=production
WORKDIR /app
COPY benchmarks/fastify_server/package.json benchmarks/fastify_server/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY benchmarks/fastify_server/ ./
USER node
CMD ["node", "server.js"]

FROM node:26.12.1-trixie-slim AS load
LABEL blood-fastify.bench=true
WORKDIR /app
COPY benchmarks/load/package.json benchmarks/load/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY benchmarks/load/ ./
USER node
