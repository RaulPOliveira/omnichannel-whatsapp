# syntax=docker/dockerfile:1
# Imagem única do back-end: a API (node dist/main.js) e o worker (node dist/worker.js).
# Build a partir da raiz do repositório:  docker build -f apps/api/Dockerfile .

ARG NODE_IMAGE=node:26.15.0-alpine

FROM ${NODE_IMAGE} AS base
# O Node 25+ não traz mais o corepack: o pnpm é instalado na versão fixada no package.json.
RUN npm install -g pnpm@12.29.0 && npm cache clean --force
WORKDIR /repo

# --- Dependências (camada reaproveitada enquanto os package.json não mudam) ---
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/db/package.json packages/db/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile

# --- Compilação ---
FROM deps AS build
COPY packages/config packages/config
COPY packages/db packages/db
COPY apps/api apps/api
# prisma generate só lê o schema; a URL abaixo é um valor fictício exigido pelo prisma.config.ts.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build \
    sh -c "pnpm --filter @omni/db build && pnpm --filter @omni/api build"

# --- Só dependências de produção ---
FROM base AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/db/package.json packages/db/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --prod

# --- Imagem final ---
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps --chown=node:node /repo /app
COPY --from=build --chown=node:node /repo/packages/db/dist packages/db/dist
COPY --from=build --chown=node:node /repo/packages/db/prisma packages/db/prisma
COPY --from=build --chown=node:node /repo/packages/db/prisma.config.ts packages/db/prisma.config.ts
COPY --from=build --chown=node:node /repo/apps/api/dist apps/api/dist
COPY --chown=node:node apps/api/docker-entrypoint.sh /usr/local/bin/docker-entrypoint-omni.sh
RUN chmod 0755 /usr/local/bin/docker-entrypoint-omni.sh \
 && mkdir -p /data/media && chown node:node /data/media
USER node
WORKDIR /app/apps/api
EXPOSE 3001
ENTRYPOINT ["/usr/local/bin/docker-entrypoint-omni.sh"]
CMD ["node", "dist/main.js"]
