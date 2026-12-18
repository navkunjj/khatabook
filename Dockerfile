# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev
COPY index.html vite.config.js ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM mongo:8.0-noble
WORKDIR /app
# The official Node executable runs on Ubuntu Noble; no package manager in runtime.
COPY --from=build /usr/local/bin/node /usr/local/bin/node
RUN node --version && mongod --version
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json server.js ./
COPY server ./server
COPY src/data ./src/data
COPY scripts/start.js scripts/docker-demo.sh ./scripts/
ENV NODE_ENV=production PORT=8080
USER mongodb
# The inherited Mongo port is not bound publicly; select the injected PORT as the HTTP target.
EXPOSE 8080
ENTRYPOINT ["/bin/bash", "/app/scripts/docker-demo.sh"]
