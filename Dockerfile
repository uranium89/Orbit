FROM node:24-alpine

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
RUN mkdir -p /data/repositories && chown node:node /data/repositories

USER node
CMD ["npm", "run", "start", "-w", "@orbit/api"]
