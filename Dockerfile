FROM node:24-alpine AS base

WORKDIR /app

RUN apk add --no-cache git

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/database/package.json packages/database/package.json
RUN npm ci --omit=dev && npm cache clean --force

COPY apps/api/src apps/api/src
COPY apps/worker/src apps/worker/src
COPY packages ./packages

# API and migration runtime: no agent CLI, no repository volume ownership beyond
# what the services need.
FROM base AS app

RUN mkdir -p /data/repositories && chown node:node /data/repositories
USER node
CMD ["npm", "run", "start", "-w", "@orbit/api"]

# Worker runtime: the packaged release must be able to run a real fa agent.
# fa is the public, MIT-licensed @uranium89/fa CLI (the pi coding agent). The
# version is pinned exactly; the build fails if the installed CLI reports a
# different version. Credentials are never supplied at build time and the
# binary is on the default PATH for the unprivileged node user.
FROM base AS worker

ARG FA_VERSION=0.4.0
RUN npm install --global --omit=dev --no-fund --no-audit "@uranium89/fa@${FA_VERSION}" \
  && npm cache clean --force \
  && test "$(fa --version)" = "${FA_VERSION}"

# Runs the FaAdapter preflight matrix (CLI version, positive preflight and the
# actionable negative cases) without a model call. Used by smoke and the
# release drill inside this image.
COPY scripts/fa-preflight.mjs scripts/fa-preflight.mjs

RUN mkdir -p /data/repositories && chown node:node /data/repositories
USER node
CMD ["npm", "run", "start", "-w", "@orbit/worker"]
