# Production image: the API, which also serves the web files and the collaboration WebSocket, as one
# process on one port. Used by docker-compose.prod.yml and by container hosts such as Railway,
# Render or Fly.io.
#
# Only Node itself may move (22-alpine, so that its security fixes arrive with every build); all
# packages come from pnpm-lock.yaml and pnpm from package.json. Nothing is installed from Alpine's
# own package list, and nothing is downloaded when the container starts.
#
# Every step carries the name writers-room: that is how ./writers-room update finds what older builds
# of this project have left behind, without touching anything else on the server.

FROM node:22-alpine AS writers-room-packages
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm install -g --no-fund --no-audit "$(node -p "require('./package.json').packageManager.split('+')[0]")" # writers-room

FROM writers-room-packages AS writers-room-all
RUN pnpm install --frozen-lockfile # writers-room

FROM writers-room-all AS writers-room-web
COPY . .
RUN pnpm --filter @writers-room/web build

# What the server needs to run, without the tools for building and testing.
FROM writers-room-packages AS writers-room-server
RUN pnpm install --frozen-lockfile --prod --filter '@writers-room/server...' # writers-room

FROM node:22-alpine AS writers-room
WORKDIR /app/apps/server
ENV NODE_ENV=production WEB_DIST=/app/apps/web/dist PORT=3000 HOST=0.0.0.0
COPY --from=writers-room-server /app /app
# 755: readable for the user below, whatever the file permissions are where the image is built.
COPY --chmod=755 tsconfig.base.json /app/
COPY --chmod=755 packages/shared /app/packages/shared
COPY --chmod=755 apps/server ./
COPY --chmod=755 --from=writers-room-web /app/apps/web/dist /app/apps/web/dist
USER node
EXPOSE 3000
# Node is started directly, so that it receives the request to stop and can store open scripts first.
CMD ["node", "--import", "tsx", "src/index.ts"]
