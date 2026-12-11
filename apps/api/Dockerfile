# Multi-stage build for the SaagarDrishti API.
# Built from the repository root:
#   docker build -f apps/api/Dockerfile -t saagardrishti-api .

FROM node:22-alpine AS build
WORKDIR /app

# Install with the lockfile first so dependency layers cache.
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @saagardrishti/shared --workspace @saagardrishti/api --include-workspace-root

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm run build -w @saagardrishti/shared && npm run build -w @saagardrishti/api

# --- runtime ---------------------------------------------------------------
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN npm ci --omit=dev --workspace @saagardrishti/shared --workspace @saagardrishti/api --include-workspace-root \
    && npm cache clean --force

COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/api/dist apps/api/dist
# Migrations, seeds and zone data are read at runtime, not compiled in.
COPY apps/api/migrations apps/api/migrations
COPY apps/api/seeds apps/api/seeds
COPY apps/api/data apps/api/data

# Do not run as root.
USER node
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/api/dist/server.js"]
