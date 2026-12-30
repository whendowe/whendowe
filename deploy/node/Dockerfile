# SPDX-License-Identifier: AGPL-3.0-or-later
# Build from the repo root: docker build -f deploy/node/Dockerfile .
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY tsconfig.base.json ./
COPY src ./src
COPY deploy/node ./deploy/node
RUN npm run build:node

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
# rc60: `docker compose exec whendowe setup-link` / `sign-in-link <address>` — print a link to
# the terminal that runs them, never to the log (deploy/node/cli.ts). `erased-list` and
# `erase-again`, or `sign-out-everyone`: README *Restoring a backup*; a backup may be from before a migration.
RUN printf '#!/bin/sh\nexec node /app/dist/deploy/node/cli.js setup-link "$@"\n' > /usr/local/bin/setup-link \
 && printf '#!/bin/sh\nexec node /app/dist/deploy/node/cli.js sign-in-link "$@"\n' > /usr/local/bin/sign-in-link \
 && printf '#!/bin/sh\nexec node /app/dist/deploy/node/cli.js erased-list "$@"\n' > /usr/local/bin/erased-list \
 && printf '#!/bin/sh\nnode /app/dist/deploy/node/migrate.js && exec node /app/dist/deploy/node/cli.js erase-again "$@"\n' > /usr/local/bin/erase-again \
 && printf '#!/bin/sh\nnode /app/dist/deploy/node/migrate.js && exec node /app/dist/deploy/node/cli.js sign-out-everyone "$@"\n' > /usr/local/bin/sign-out-everyone \
 && chmod 755 /usr/local/bin/setup-link /usr/local/bin/sign-in-link /usr/local/bin/erased-list /usr/local/bin/erase-again /usr/local/bin/sign-out-everyone
# rc60: the database and the generated key each in a volume of their own, owned by the
# unprivileged user the server runs as (the image's `node`, not root). A named volume mounted
# there starts with this ownership.
RUN mkdir -p /data /keys && chown node:node /data /keys && chmod 700 /keys
ENV DATABASE_URL=file:/data/whendowe.db KEY_FILE=/keys/token-key
# rc77: named in the log line of a page that failed; empty means unknown.
ARG VERSION=unknown
ENV APP_VERSION=$VERSION
USER node
EXPOSE 8080
# Migrate-then-serve: same plain .sql migrations wrangler applies on Cloudflare.
# `exec`: the server, not the shell, gets the container's stop signal.
CMD ["sh", "-c", "node dist/deploy/node/migrate.js && exec node dist/deploy/node/server.js"]
